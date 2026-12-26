/**
 * AtithiOps V14.3 — Pure Synthetic Wireframe State Machine
 * Shared across all 5 clickable pre-production wireframe flows:
 *   1. Hotel Approval
 *   2. Agency / Operator
 *   3. Worker Attendance (mobile-first)
 *   4. Offline Paper Reconciliation
 *   5. Finance & Accounting
 *
 * ZERO real PII, ZERO live payments, ₹0 worker software fee (workerSoftwareFeePaise()).
 * Every mutation returns the mapped OpenAPI operationId from src/data/sqlSchema.ts.
 */

import { transitionShiftStatus, workerSoftwareFeePaise, type ShiftAssignmentStatus } from './attendance';
import { INR, type Paise } from './commercial';
import { sha256HexSync } from './ledger';
import {
  approveBanquetReport,
  issueReportCorrection,
  v13CountBillableReports,
  type StatefulReportRecord,
} from './v13Engine';

export type WireframeRole =
  | 'HOTEL_MANAGER'
  | 'OPERATOR_ADMIN'
  | 'WORKER'
  | 'OFFLINE_CLERK'
  | 'HOTEL_FINANCE';

export type WireframeFlowId = 'hotel' | 'operator' | 'worker' | 'offline' | 'finance';

export type WireframeUiState = 'ready' | 'loading' | 'empty' | 'error' | 'offline';

export type BookingWireframeStatus =
  | 'DRAFT'
  | 'OPEN'
  | 'ACCEPTED_BY_AGENCY'
  | 'REPORT_SUBMITTED'
  | 'APPROVED'
  | 'CANCELLED'
  | 'CLOSED';

export interface WireframeBooking {
  id: string;
  eventTitle: string;
  venueName: string;
  eventDate: string;
  requestedHeadcount: number;
  status: BookingWireframeStatus;
  acceptedByAgency?: string;
  createdBy: string;
  ratePerShiftPaise: Paise;
  gstRateBps: number; // 1800 = 18% GST
}

export interface WireframeCrewAssignment {
  id: string;
  bookingId: string;
  workerCode: string; // Synthetic code only (e.g., CRW-01) — zero real PII
  displayName: string; // Fictional synthetic label (e.g., Demo Steward 01)
  roleLabel: string;
  status: ShiftAssignmentStatus;
  wagePaise: Paise;
  workerSoftwareFeePaise: 0; // Always ₹0
  overtimeMinutes: number;
  workerConfirmed: boolean;
  disputeReason?: string;
  replacesId?: string;
  checkInIso?: string;
  checkOutIso?: string;
}

export interface WireframeReport extends StatefulReportRecord {
  eventTitle: string;
  eventDate: string;
  headcountRequested: number;
  headcountVerified: number;
  overtimeMinutesTotal: number;
  note: string;
  timestampIso: string;
}

export interface OfflinePaperRecord {
  id: string;
  bookingId: string;
  paperRef: string;
  idempotencyKey: string;
  headcount: number;
  note: string;
  payloadFingerprint: string;
  syncStatus: 'QUEUED' | 'SYNCED' | 'DUPLICATE_SKIPPED' | 'CONFLICT';
  conflictResolution?: 'KEEP_SERVER' | 'KEEP_PAPER_V2';
  syncedAtIso?: string;
}

export interface ServerSyncedPaperRef {
  paperRef: string;
  idempotencyKey: string;
  headcount: number;
  payloadFingerprint: string;
}

export interface FinanceAdjustment {
  id: string;
  reportId: string;
  type: 'PAYMENT_RECEIPT' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
  amountPaise: Paise;
  note: string;
  timestampIso: string;
}

export interface WireframeAuditEntry {
  id: string;
  timestampIso: string;
  actor: string;
  role: WireframeRole;
  action: string;
  operationId: string;
  detail: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}

export interface WireframeState {
  bookings: WireframeBooking[];
  activeBookingId: string;
  crew: WireframeCrewAssignment[];
  reports: WireframeReport[];
  offlineQueue: OfflinePaperRecord[];
  serverSyncedRefs: ServerSyncedPaperRef[];
  adjustments: FinanceAdjustment[];
  auditLog: WireframeAuditEntry[];
  collectedBasePaise: Paise; // Base ex-GST collected cash for GST collected vs invoiced split
  e2eStep: number; // 0 = not started, 1..10 = completed E2E milestone
  workerSoftwareFeePaise: 0;
  lastOperationId: string;
  csvExportedCount: number;
}

export interface WireframeActionResult {
  ok: boolean;
  state: WireframeState;
  operationId: string;
  message: string;
}

export interface E2EStepMeta {
  step: number;
  label: string;
  flow: WireframeFlowId;
  operationId: string;
  description: string;
}

export const E2E_SHORTAGE_STEPS: E2EStepMeta[] = [
  { step: 1, label: '20 requested', flow: 'hotel', operationId: 'createBooking', description: 'Hotel creates booking EVT-204 for 20 banquet crew.' },
  { step: 2, label: '20 assigned', flow: 'operator', operationId: 'createAssignment', description: 'Agency accepts booking and assigns CRW-01 to CRW-20.' },
  { step: 3, label: '18 arrived', flow: 'worker', operationId: 'recordAssignmentClock', description: '18 crew clock in; CRW-19 and CRW-20 marked NO_SHOW.' },
  { step: 4, label: '2 shortage alert', flow: 'hotel', operationId: 'getBookingById', description: 'Live headcount alert flags 2 unfilled seats (18/20).' },
  { step: 5, label: '2 replaced', flow: 'operator', operationId: 'createAssignment', description: 'NO_SHOW rows move to REPLACED; CRW-21 & CRW-22 fill seats (20/20).' },
  { step: 6, label: 'Attendance verified', flow: 'worker', operationId: 'verifyAssignmentAttendance', description: 'Crew clocks out (+30m captain OT), confirms, supervisor verifies 20/20.' },
  { step: 7, label: 'Report submitted', flow: 'operator', operationId: 'submitReport', description: 'Agency submits signed report EVT-204-V1 (20/20).' },
  { step: 8, label: 'Hotel approve + v2', flow: 'hotel', operationId: 'supersedeReport', description: 'Hotel approves v1 (billable=1) and drafts v2 correction (v1 stays billable).' },
  { step: 9, label: 'Finance + GST + CSV', flow: 'finance', operationId: 'exportReport', description: 'Finance records partial receipt (invoiced vs collected GST) & builds safe CSV.' },
  { step: 10, label: 'Audit closure', flow: 'hotel', operationId: 'getLedgerTrialBalance', description: 'All 20 seats verified, zero shortage, ₹0 worker fee, full audit trail sealed.' },
];

export const WIREFRAME_OPERATION_MAP: Record<WireframeFlowId, Array<{ action: string; operationId: string }>> = {
  hotel: [
    { action: 'Create booking / headcount', operationId: 'createBooking' },
    { action: 'View shortage alert', operationId: 'getBookingById' },
    { action: 'Cancel booking', operationId: 'cancelBooking' },
    { action: 'Approve report', operationId: 'acceptReport' },
    { action: 'Reject report', operationId: 'rejectReport' },
    { action: 'Request v2 correction', operationId: 'supersedeReport' },
  ],
  operator: [
    { action: 'Accept booking / review', operationId: 'getBookingById' },
    { action: 'Assign crew / replace no-show', operationId: 'createAssignment' },
    { action: 'Submit signed report', operationId: 'submitReport' },
  ],
  worker: [
    { action: 'Accept / decline / clock in-out', operationId: 'recordAssignmentClock' },
    { action: 'Confirm & verify attendance', operationId: 'verifyAssignmentAttendance' },
    { action: 'Raise attendance dispute', operationId: 'openDispute' },
  ],
  offline: [
    { action: 'Queue / sync paper ref', operationId: 'uploadPaperBackupReport' },
    { action: 'Resolve sync conflict', operationId: 'resolveDispute' },
  ],
  finance: [
    { action: 'Review accepted reports', operationId: 'listBookingReports' },
    { action: 'GST & trial balance preview', operationId: 'getLedgerTrialBalance' },
    { action: 'Record simulated adjustment', operationId: 'createLedgerReversal' },
    { action: 'Export Tally/Zoho CSV', operationId: 'exportReport' },
  ],
};

function makeTimestamp(seq: number): string {
  const baseMin = 30 + (seq % 28);
  const hour = 17 + Math.floor(seq / 28);
  const hh = String(Math.min(23, hour)).padStart(2, '0');
  const mm = String(baseMin).padStart(2, '0');
  return `2026-12-28T${hh}:${mm}:00+05:30`;
}

function appendAudit(
  state: WireframeState,
  entry: Omit<WireframeAuditEntry, 'id' | 'timestampIso'>
): WireframeAuditEntry[] {
  const seq = state.auditLog.length + 1;
  return [
    {
      id: `AUD-${String(seq).padStart(3, '0')}`,
      timestampIso: makeTimestamp(seq),
      ...entry,
    },
    ...state.auditLog,
  ];
}

export function neutralizeCsvCell(raw: string | number | boolean | null | undefined): string {
  const s = String(raw ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function computePaperFingerprint(input: {
  bookingId: string;
  paperRef: string;
  headcount: number;
  note: string;
}): string {
  return sha256HexSync(
    JSON.stringify({
      bookingId: input.bookingId.trim().toUpperCase(),
      paperRef: input.paperRef.trim().toUpperCase(),
      headcount: input.headcount,
      note: input.note.trim(),
    })
  );
}

export function createInitialWireframeState(): WireframeState {
  const seedRef = {
    paperRef: 'PPR-204-01',
    idempotencyKey: 'OFFLINE:EVT-204:PPR-204-01',
    headcount: 18,
    note: 'Gate register sheet #1 signed at 18:05 IST (synthetic).',
  };
  const seedFp = computePaperFingerprint({ bookingId: 'EVT-204', ...seedRef });
  const workerFee = workerSoftwareFeePaise() as 0;

  return {
    bookings: [
      {
        id: 'EVT-204',
        eventTitle: 'Grand Courtyard Banquet — Demo Event',
        venueName: 'Sample Heritage Hall A (Synthetic)',
        eventDate: '2026-12-28',
        requestedHeadcount: 20,
        status: 'OPEN',
        createdBy: 'mgr_demo_hotel',
        ratePerShiftPaise: INR(1250), // Synthetic hotel billing rate per shift ex-GST
        gstRateBps: 1800,
      },
    ],
    activeBookingId: 'EVT-204',
    crew: [],
    reports: [],
    offlineQueue: [
      {
        id: 'OFL-001',
        bookingId: 'EVT-204',
        paperRef: seedRef.paperRef,
        idempotencyKey: seedRef.idempotencyKey,
        headcount: seedRef.headcount,
        note: seedRef.note,
        payloadFingerprint: seedFp,
        syncStatus: 'SYNCED',
        syncedAtIso: '2026-12-28T18:10:00+05:30',
      },
    ],
    serverSyncedRefs: [
      {
        paperRef: seedRef.paperRef,
        idempotencyKey: seedRef.idempotencyKey,
        headcount: seedRef.headcount,
        payloadFingerprint: seedFp,
      },
    ],
    adjustments: [],
    auditLog: [
      {
        id: 'AUD-001',
        timestampIso: '2026-12-28T17:00:00+05:30',
        actor: 'mgr_demo_hotel',
        role: 'HOTEL_MANAGER',
        action: 'Booking created (synthetic seed)',
        operationId: 'createBooking',
        detail: 'EVT-204 created with 20 banquet crew requested. ₹0 worker software fee.',
        tone: 'info',
      },
    ],
    collectedBasePaise: 0,
    e2eStep: 1,
    workerSoftwareFeePaise: workerFee,
    lastOperationId: 'createBooking',
    csvExportedCount: 0,
  };
}

export function getBookingHeadcountSummary(state: WireframeState, bookingId: string) {
  const booking = state.bookings.find((b) => b.id === bookingId);
  const rows = state.crew.filter((c) => c.bookingId === bookingId);
  const requested = booking?.requestedHeadcount ?? 0;
  const activeRows = rows.filter(
    (c) => c.status !== 'NO_SHOW' && c.status !== 'DECLINED' && c.status !== 'REPLACED'
  );
  const arrivedRows = rows.filter(
    (c) =>
      c.status === 'CHECKED_IN' ||
      c.status === 'CHECKED_OUT' ||
      c.status === 'VERIFIED' ||
      c.status === 'SETTLED' ||
      c.status === 'RESOLVED_BY_REVIEWER'
  );
  const noShowCount = rows.filter((c) => c.status === 'NO_SHOW').length;
  const replacedCount = rows.filter((c) => c.status === 'REPLACED').length;
  const verifiedCount = rows.filter((c) => c.status === 'VERIFIED' || c.status === 'SETTLED').length;
  const disputedCount = rows.filter((c) => c.status === 'DISPUTED').length;
  const overtimeMinutesTotal = activeRows.reduce((sum, c) => sum + c.overtimeMinutes, 0);
  const shortageCount = Math.max(0, requested - activeRows.length);

  return {
    requested,
    totalRows: rows.length,
    activeAssigned: activeRows.length,
    arrivedCount: arrivedRows.length,
    noShowCount,
    replacedCount,
    verifiedCount,
    disputedCount,
    shortageCount,
    overtimeMinutesTotal,
  };
}

export function createWireframeBooking(
  state: WireframeState,
  input: {
    eventTitle: string;
    venueName: string;
    eventDate: string;
    requestedHeadcount: number;
    actor?: string;
  }
): WireframeActionResult {
  const title = input.eventTitle.trim();
  const venue = input.venueName.trim() || 'Sample Hall (Synthetic)';
  const count = Math.floor(input.requestedHeadcount);
  if (!title) {
    return { ok: false, state, operationId: 'createBooking', message: 'Booking title is required.' };
  }
  if (!Number.isFinite(count) || count < 1 || count > 200) {
    return { ok: false, state, operationId: 'createBooking', message: 'Headcount must be between 1 and 200.' };
  }
  const nextId = `EVT-${204 + state.bookings.length}`;
  const booking: WireframeBooking = {
    id: nextId,
    eventTitle: title,
    venueName: venue,
    eventDate: input.eventDate || '2026-12-29',
    requestedHeadcount: count,
    status: 'OPEN',
    createdBy: input.actor ?? 'mgr_demo_hotel',
    ratePerShiftPaise: INR(1250),
    gstRateBps: 1800,
  };
  const nextState: WireframeState = {
    ...state,
    bookings: [...state.bookings, booking],
    activeBookingId: nextId,
    lastOperationId: 'createBooking',
    auditLog: appendAudit(state, {
      actor: booking.createdBy,
      role: 'HOTEL_MANAGER',
      action: `Created booking ${nextId}`,
      operationId: 'createBooking',
      detail: `${title} — ${count} workers requested at ${venue}.`,
      tone: 'success',
    }),
  };
  return { ok: true, state: nextState, operationId: 'createBooking', message: `Booking ${nextId} created (${count} requested).` };
}

export function updateBookingHeadcount(
  state: WireframeState,
  bookingId: string,
  headcount: number,
  actor = 'mgr_demo_hotel'
): WireframeActionResult {
  const count = Math.floor(headcount);
  if (!Number.isFinite(count) || count < 1 || count > 200) {
    return { ok: false, state, operationId: 'createBooking', message: 'Headcount must be between 1 and 200.' };
  }
  const target = state.bookings.find((b) => b.id === bookingId);
  if (!target) return { ok: false, state, operationId: 'createBooking', message: `Booking ${bookingId} not found.` };
  if (target.status === 'CANCELLED' || target.status === 'CLOSED' || target.status === 'APPROVED' || target.status === 'REPORT_SUBMITTED') {
    return { ok: false, state, operationId: 'createBooking', message: `Cannot change headcount on ${target.status} booking.` };
  }
  const nextState: WireframeState = {
    ...state,
    bookings: state.bookings.map((b) => (b.id === bookingId ? { ...b, requestedHeadcount: count } : b)),
    lastOperationId: 'createBooking',
    auditLog: appendAudit(state, {
      actor,
      role: 'HOTEL_MANAGER',
      action: `Updated headcount (${bookingId})`,
      operationId: 'createBooking',
      detail: `Requested crew adjusted ${target.requestedHeadcount} → ${count}.`,
      tone: 'info',
    }),
  };
  return { ok: true, state: nextState, operationId: 'createBooking', message: `Headcount set to ${count} on ${bookingId}.` };
}

export function cancelWireframeBooking(
  state: WireframeState,
  bookingId: string,
  actor = 'mgr_demo_hotel'
): WireframeActionResult {
  const target = state.bookings.find((b) => b.id === bookingId);
  if (!target) return { ok: false, state, operationId: 'cancelBooking', message: `Booking ${bookingId} not found.` };
  if (target.status === 'CANCELLED' || target.status === 'APPROVED' || target.status === 'CLOSED') {
    return {
      ok: false,
      state,
      operationId: 'cancelBooking',
      message: `Cannot cancel booking ${bookingId} once ${target.status}. Issue a linked credit note or reversal instead.`,
    };
  }
  const nextState: WireframeState = {
    ...state,
    bookings: state.bookings.map((b) => (b.id === bookingId ? { ...b, status: 'CANCELLED' } : b)),
    reports: state.reports.map((r) => (r.bookingId === bookingId ? { ...r, cancelled: true } : r)),
    lastOperationId: 'cancelBooking',
    auditLog: appendAudit(state, {
      actor,
      role: 'HOTEL_MANAGER',
      action: `Cancelled booking ${bookingId}`,
      operationId: 'cancelBooking',
      detail: 'Booking marked CANCELLED; linked reports excluded from billable count.',
      tone: 'warning',
    }),
  };
  return { ok: true, state: nextState, operationId: 'cancelBooking', message: `Booking ${bookingId} cancelled.` };
}

export function agencyAcceptBooking(
  state: WireframeState,
  bookingId: string,
  actor = 'ops_demo_agency'
): WireframeActionResult {
  const target = state.bookings.find((b) => b.id === bookingId);
  if (!target) return { ok: false, state, operationId: 'getBookingById', message: `Booking ${bookingId} not found.` };
  if (target.status === 'CANCELLED' || target.status === 'CLOSED' || target.status === 'APPROVED' || target.status === 'REPORT_SUBMITTED') {
    return { ok: false, state, operationId: 'getBookingById', message: `Cannot accept ${target.status} booking.` };
  }
  const nextState: WireframeState = {
    ...state,
    bookings: state.bookings.map((b) =>
      b.id === bookingId ? { ...b, status: 'ACCEPTED_BY_AGENCY', acceptedByAgency: actor } : b
    ),
    lastOperationId: 'getBookingById',
    auditLog: appendAudit(state, {
      actor,
      role: 'OPERATOR_ADMIN',
      action: `Agency accepted ${bookingId}`,
      operationId: 'getBookingById',
      detail: `Committed to fulfill ${target.requestedHeadcount} crew seats.`,
      tone: 'success',
    }),
  };
  return { ok: true, state: nextState, operationId: 'getBookingById', message: `Agency accepted ${bookingId}.` };
}

export function assignCrewToBooking(
  state: WireframeState,
  bookingId: string,
  count?: number,
  actor = 'ops_demo_agency'
): WireframeActionResult {
  const booking = state.bookings.find((b) => b.id === bookingId);
  if (!booking) return { ok: false, state, operationId: 'createAssignment', message: `Booking ${bookingId} not found.` };
  if (booking.status === 'CANCELLED' || booking.status === 'CLOSED' || booking.status === 'APPROVED' || booking.status === 'REPORT_SUBMITTED') {
    return { ok: false, state, operationId: 'createAssignment', message: `Cannot assign crew to ${booking.status} booking.` };
  }
  const summary = getBookingHeadcountSummary(state, bookingId);
  const toAssign = count ?? summary.shortageCount;
  if (toAssign <= 0) {
    return { ok: false, state, operationId: 'createAssignment', message: 'All requested seats are already actively assigned.' };
  }
  if (toAssign > summary.shortageCount) {
    return {
      ok: false,
      state,
      operationId: 'createAssignment',
      message: `Seat capacity guard: only ${summary.shortageCount} open slot(s) remaining on ${bookingId}.`,
    };
  }
  const startIdx = state.crew.filter((c) => c.bookingId === bookingId).length + 1;
  const newRows: WireframeCrewAssignment[] = [];
  for (let i = 0; i < toAssign; i++) {
    const seq = startIdx + i;
    const code = `CRW-${String(seq).padStart(2, '0')}`;
    const isCaptain = seq === 1;
    newRows.push({
      id: `${bookingId}-${code}`,
      bookingId,
      workerCode: code,
      displayName: isCaptain ? `Demo Captain ${String(seq).padStart(2, '0')}` : `Demo Steward ${String(seq).padStart(2, '0')}`,
      roleLabel: isCaptain ? 'Banquet Captain' : 'Service Steward',
      status: 'ACCEPTED',
      wagePaise: isCaptain ? INR(1400) : INR(1000),
      workerSoftwareFeePaise: 0,
      overtimeMinutes: 0,
      workerConfirmed: false,
    });
  }
  const nextState: WireframeState = {
    ...state,
    bookings: state.bookings.map((b) =>
      b.id === bookingId && b.status === 'OPEN'
        ? { ...b, status: 'ACCEPTED_BY_AGENCY', acceptedByAgency: actor }
        : b
    ),
    crew: [...state.crew, ...newRows],
    e2eStep: Math.max(state.e2eStep, bookingId === 'EVT-204' && summary.activeAssigned + toAssign === 20 ? 2 : state.e2eStep),
    lastOperationId: 'createAssignment',
    auditLog: appendAudit(state, {
      actor,
      role: 'OPERATOR_ADMIN',
      action: `Assigned ${toAssign} crew (${bookingId})`,
      operationId: 'createAssignment',
      detail: `Active seats now ${summary.activeAssigned + toAssign}/${booking.requestedHeadcount}. Worker fee: ₹0.`,
      tone: 'success',
    }),
  };
  return {
    ok: true,
    state: nextState,
    operationId: 'createAssignment',
    message: `Assigned ${toAssign} synthetic crew member(s) (${summary.activeAssigned + toAssign}/${booking.requestedHeadcount}).`,
  };
}

export function markCrewArrivedAndNoShows(
  state: WireframeState,
  bookingId: string,
  noShowCount: number,
  actor = 'ops_demo_agency'
): WireframeActionResult {
  const booking = state.bookings.find((b) => b.id === bookingId);
  if (!booking) return { ok: false, state, operationId: 'recordAssignmentClock', message: `Booking ${bookingId} not found.` };
  const candidates = state.crew.filter(
    (c) => c.bookingId === bookingId && (c.status === 'ACCEPTED' || c.status === 'INVITED')
  );
  if (candidates.length === 0) {
    return { ok: false, state, operationId: 'recordAssignmentClock', message: 'No pending ACCEPTED/INVITED crew to clock in.' };
  }
  const clampedNoShows = Math.max(0, Math.min(candidates.length, Math.floor(noShowCount)));
  const noShowIds = new Set(candidates.slice(candidates.length - clampedNoShows).map((c) => c.id));
  const checkIn = '2026-12-28T17:55:00+05:30';

  const nextCrew = state.crew.map((c) => {
    if (c.bookingId !== bookingId) return c;
    if (noShowIds.has(c.id)) {
      const tr = transitionShiftStatus(c.status, 'NO_SHOW');
      return tr.ok ? { ...c, status: tr.nextStatus } : c;
    }
    if (c.status === 'ACCEPTED') {
      const tr = transitionShiftStatus(c.status, 'CHECKED_IN');
      return tr.ok ? { ...c, status: tr.nextStatus, checkInIso: checkIn } : c;
    }
    return c;
  });

  const nextState: WireframeState = {
    ...state,
    crew: nextCrew,
    e2eStep:
      bookingId === 'EVT-204' && clampedNoShows > 0
        ? Math.max(state.e2eStep, 4)
        : state.e2eStep,
    lastOperationId: 'recordAssignmentClock',
    auditLog: appendAudit(state, {
      actor,
      role: 'OPERATOR_ADMIN',
      action: `Recorded arrivals & ${clampedNoShows} no-show(s)`,
      operationId: 'recordAssignmentClock',
      detail: `${candidates.length - clampedNoShows} clocked in; ${clampedNoShows} marked NO_SHOW (shortage alert triggered).`,
      tone: clampedNoShows > 0 ? 'warning' : 'success',
    }),
  };
  return {
    ok: true,
    state: nextState,
    operationId: 'recordAssignmentClock',
    message:
      clampedNoShows > 0
        ? `${candidates.length - clampedNoShows} arrived, ${clampedNoShows} NO_SHOW flagged — shortage alert active.`
        : `${candidates.length} crew clocked in.`,
  };
}

export function replaceNoShows(
  state: WireframeState,
  bookingId: string,
  actor = 'ops_demo_agency'
): WireframeActionResult {
  const booking = state.bookings.find((b) => b.id === bookingId);
  if (!booking) return { ok: false, state, operationId: 'createAssignment', message: `Booking ${bookingId} not found.` };
  const noShows = state.crew.filter((c) => c.bookingId === bookingId && c.status === 'NO_SHOW');
  if (noShows.length === 0) {
    return { ok: false, state, operationId: 'createAssignment', message: 'No NO_SHOW assignments need replacement.' };
  }
  const noShowIds = new Set(noShows.map((c) => c.id));
  let seq = state.crew.filter((c) => c.bookingId === bookingId).length + 1;
  const replacements: WireframeCrewAssignment[] = noShows.map((orig) => {
    const code = `CRW-${String(seq).padStart(2, '0')}`;
    const num = seq++;
    return {
      id: `${bookingId}-${code}`,
      bookingId,
      workerCode: code,
      displayName: `Demo Replacement ${String(num).padStart(2, '0')}`,
      roleLabel: orig.roleLabel,
      status: 'CHECKED_IN',
      wagePaise: orig.wagePaise,
      workerSoftwareFeePaise: 0,
      overtimeMinutes: 0,
      workerConfirmed: false,
      replacesId: orig.id,
      checkInIso: '2026-12-28T18:20:00+05:30',
    };
  });
  const nextCrew = [
    ...state.crew.map((c) => {
      if (!noShowIds.has(c.id)) return c;
      const tr = transitionShiftStatus(c.status, 'REPLACED');
      return tr.ok ? { ...c, status: tr.nextStatus } : c;
    }),
    ...replacements,
  ];
  const nextState: WireframeState = {
    ...state,
    crew: nextCrew,
    e2eStep: bookingId === 'EVT-204' ? Math.max(state.e2eStep, 5) : state.e2eStep,
    lastOperationId: 'createAssignment',
    auditLog: appendAudit(state, {
      actor,
      role: 'OPERATOR_ADMIN',
      action: `Replaced ${noShows.length} no-show(s)`,
      operationId: 'createAssignment',
      detail: `${noShows.map((n) => n.workerCode).join(', ')} → REPLACED; added ${replacements.map((r) => r.workerCode).join(', ')} (linked replacesId).`,
      tone: 'success',
    }),
  };
  return {
    ok: true,
    state: nextState,
    operationId: 'createAssignment',
    message: `Replaced ${noShows.length} no-show(s) with linked backup crew (${replacements.map((r) => r.workerCode).join(', ')}).`,
  };
}

export function performWorkerShiftAction(
  state: WireframeState,
  assignmentId: string,
  action: 'ACCEPT' | 'DECLINE' | 'CLOCK_IN' | 'CLOCK_OUT' | 'ADD_OVERTIME' | 'CONFIRM' | 'VERIFY' | 'DISPUTE',
  meta?: { reason?: string; actor?: string; reviewerId?: string }
): WireframeActionResult {
  const row = state.crew.find((c) => c.id === assignmentId);
  const opId =
    action === 'DISPUTE'
      ? 'openDispute'
      : action === 'VERIFY' || action === 'CONFIRM'
      ? 'verifyAssignmentAttendance'
      : 'recordAssignmentClock';

  if (!row) return { ok: false, state, operationId: opId, message: `Assignment ${assignmentId} not found.` };

  if (action === 'ADD_OVERTIME') {
    if (row.status !== 'CHECKED_IN' && row.status !== 'CHECKED_OUT') {
      return {
        ok: false,
        state,
        operationId: opId,
        message: `Cannot add overtime while shift status is ${row.status} (must be CHECKED_IN or CHECKED_OUT).`,
      };
    }
    const nextCrew = state.crew.map((c) =>
      c.id === assignmentId ? { ...c, overtimeMinutes: c.overtimeMinutes + 30 } : c
    );
    return {
      ok: true,
      operationId: opId,
      message: `Added +30 min overtime for ${row.workerCode} (total ${row.overtimeMinutes + 30} min).`,
      state: {
        ...state,
        crew: nextCrew,
        lastOperationId: opId,
        auditLog: appendAudit(state, {
          actor: meta?.actor ?? row.workerCode,
          role: 'WORKER',
          action: `Logged overtime (${row.workerCode})`,
          operationId: opId,
          detail: `+30m overtime added (₹0 worker software fee).`,
          tone: 'info',
        }),
      },
    };
  }

  if (action === 'CONFIRM') {
    if (row.status !== 'CHECKED_OUT' && row.status !== 'VERIFIED') {
      return {
        ok: false,
        state,
        operationId: opId,
        message: 'Clock out before confirming attendance.',
      };
    }
    return {
      ok: true,
      operationId: opId,
      message: `${row.workerCode} confirmed attendance & ₹0 software fee.`,
      state: {
        ...state,
        crew: state.crew.map((c) => (c.id === assignmentId ? { ...c, workerConfirmed: true } : c)),
        lastOperationId: opId,
        auditLog: appendAudit(state, {
          actor: row.workerCode,
          role: 'WORKER',
          action: `Worker confirmed shift (${row.workerCode})`,
          operationId: opId,
          detail: `Hours & ${row.overtimeMinutes}m OT confirmed by worker.`,
          tone: 'success',
        }),
      },
    };
  }

  const targetMap: Record<'ACCEPT' | 'DECLINE' | 'CLOCK_IN' | 'CLOCK_OUT' | 'VERIFY' | 'DISPUTE', ShiftAssignmentStatus> = {
    ACCEPT: 'ACCEPTED',
    DECLINE: 'DECLINED',
    CLOCK_IN: 'CHECKED_IN',
    CLOCK_OUT: 'CHECKED_OUT',
    VERIFY: 'VERIFIED',
    DISPUTE: 'DISPUTED',
  };
  const target = targetMap[action];
  const tr = transitionShiftStatus(
    row.status,
    target,
    action === 'VERIFY'
      ? { submitterId: row.workerCode, independentReviewerId: meta?.reviewerId ?? 'sup_demo_hotel' }
      : undefined
  );
  if (!tr.ok) {
    return { ok: false, state, operationId: opId, message: tr.error ?? 'Transition blocked.' };
  }

  const nextCrew = state.crew.map((c) => {
    if (c.id !== assignmentId) return c;
    return {
      ...c,
      status: tr.nextStatus,
      checkInIso: action === 'CLOCK_IN' ? '2026-12-28T17:58:00+05:30' : c.checkInIso,
      checkOutIso: action === 'CLOCK_OUT' ? '2026-12-28T23:30:00+05:30' : c.checkOutIso,
      disputeReason: action === 'DISPUTE' ? meta?.reason?.trim() || 'Overtime mismatch flagged by worker' : c.disputeReason,
    };
  });

  return {
    ok: true,
    operationId: opId,
    message: `${row.workerCode}: ${row.status} → ${tr.nextStatus}.`,
    state: {
      ...state,
      crew: nextCrew,
      lastOperationId: opId,
      auditLog: appendAudit(state, {
        actor: meta?.actor ?? (action === 'VERIFY' ? 'sup_demo_hotel' : row.workerCode),
        role: action === 'VERIFY' ? 'HOTEL_MANAGER' : 'WORKER',
        action: `${row.workerCode}: ${row.status} → ${tr.nextStatus}`,
        operationId: opId,
        detail: action === 'DISPUTE' ? meta?.reason?.trim() || 'Overtime dispute opened.' : 'Validated by fail-closed state machine.',
        tone: action === 'DISPUTE' ? 'warning' : 'success',
      }),
    },
  };
}

export function verifyAllActiveAttendance(
  state: WireframeState,
  bookingId: string,
  reviewerId = 'sup_demo_hotel'
): WireframeActionResult {
  let verifiedNow = 0;
  const nextCrew = state.crew.map((c) => {
    if (c.bookingId !== bookingId) return c;
    if (c.status === 'NO_SHOW' || c.status === 'DECLINED' || c.status === 'REPLACED' || c.status === 'VERIFIED' || c.status === 'SETTLED') {
      return c;
    }
    let next: WireframeCrewAssignment = { ...c };
    if (next.status === 'ACCEPTED') {
      const trIn = transitionShiftStatus(next.status, 'CHECKED_IN');
      if (trIn.ok) next = { ...next, status: trIn.nextStatus, checkInIso: next.checkInIso ?? '2026-12-28T17:55:00+05:30' };
    }
    if (next.status === 'CHECKED_IN') {
      const trOut = transitionShiftStatus(next.status, 'CHECKED_OUT');
      if (trOut.ok) {
        next = {
          ...next,
          status: trOut.nextStatus,
          checkOutIso: next.checkOutIso ?? '2026-12-28T23:30:00+05:30',
          overtimeMinutes: next.workerCode === 'CRW-01' && next.overtimeMinutes === 0 ? 30 : next.overtimeMinutes,
        };
      }
    }
    if (next.status === 'CHECKED_OUT') {
      const trVer = transitionShiftStatus(next.status, 'VERIFIED', {
        submitterId: next.workerCode,
        independentReviewerId: reviewerId,
      });
      if (trVer.ok) {
        next = { ...next, status: trVer.nextStatus, workerConfirmed: true };
        verifiedNow += 1;
      }
    }
    return next;
  });

  if (verifiedNow === 0) {
    return {
      ok: false,
      state,
      operationId: 'verifyAssignmentAttendance',
      message: 'No active shifts pending clock-out/verification.',
    };
  }
  const summary = getBookingHeadcountSummary({ ...state, crew: nextCrew }, bookingId);
  return {
    ok: true,
    operationId: 'verifyAssignmentAttendance',
    message: `Verified ${verifiedNow} shift(s) independently (${summary.verifiedCount}/${summary.requested}).`,
    state: {
      ...state,
      crew: nextCrew,
      e2eStep: bookingId === 'EVT-204' ? Math.max(state.e2eStep, 6) : state.e2eStep,
      lastOperationId: 'verifyAssignmentAttendance',
      auditLog: appendAudit(state, {
        actor: reviewerId,
        role: 'HOTEL_MANAGER',
        action: `Verified attendance (${bookingId})`,
        operationId: 'verifyAssignmentAttendance',
        detail: `${verifiedNow} shifts clocked out, confirmed, and independently verified.`,
        tone: 'success',
      }),
    },
  };
}

export function submitSignedBookingReport(
  state: WireframeState,
  bookingId: string,
  actor = 'ops_demo_agency',
  note = 'Signed shift roster submitted with independent supervisor verification.'
): WireframeActionResult {
  const booking = state.bookings.find((b) => b.id === bookingId);
  if (!booking) return { ok: false, state, operationId: 'submitReport', message: `Booking ${bookingId} not found.` };
  if (booking.status === 'CANCELLED') {
    return { ok: false, state, operationId: 'submitReport', message: 'Cannot submit report on a CANCELLED booking.' };
  }
  const existingOpen = state.reports.find(
    (r) => r.bookingId === bookingId && (r.status === 'SUBMITTED' || r.status === 'ACCEPTED')
  );
  if (existingOpen) {
    return {
      ok: false,
      state,
      operationId: 'submitReport',
      message: `Report ${existingOpen.id} already exists (${existingOpen.status}). Use Request v2 correction to amend.`,
    };
  }
  const summary = getBookingHeadcountSummary(state, bookingId);
  // P0-06 FIX: Never fall back to activeAssigned when verifiedCount === 0!
  if (summary.verifiedCount === 0) {
    return {
      ok: false,
      state,
      operationId: 'submitReport',
      message: `Cannot submit report for ${bookingId}: 0 workers have verified attendance.`,
    };
  }
  const nextVer = state.reports.filter((r) => r.bookingId === bookingId).length + 1;
  const rpt: WireframeReport = {
    id: `${bookingId}-V${nextVer}`,
    bookingId,
    eventTitle: booking.eventTitle,
    eventDate: booking.eventDate,
    version: nextVer,
    cancelled: false,
    hotelSigned: false,
    softwareQualified: false,
    submittedBy: actor,
    status: 'SUBMITTED',
    headcountRequested: booking.requestedHeadcount,
    headcountVerified: summary.verifiedCount,
    overtimeMinutesTotal: summary.overtimeMinutesTotal,
    note,
    timestampIso: '2026-12-28T23:45:00+05:30',
  };
  return {
    ok: true,
    operationId: 'submitReport',
    message: `Submitted signed report ${rpt.id} (${rpt.headcountVerified}/${rpt.headcountRequested}).`,
    state: {
      ...state,
      bookings: state.bookings.map((b) => (b.id === bookingId ? { ...b, status: 'REPORT_SUBMITTED' } : b)),
      reports: [...state.reports, rpt],
      e2eStep: bookingId === 'EVT-204' ? Math.max(state.e2eStep, 7) : state.e2eStep,
      lastOperationId: 'submitReport',
      auditLog: appendAudit(state, {
        actor,
        role: 'OPERATOR_ADMIN',
        action: `Submitted ${rpt.id}`,
        operationId: 'submitReport',
        detail: `${rpt.headcountVerified}/${rpt.headcountRequested} verified, ${rpt.overtimeMinutesTotal}m OT.`,
        tone: 'info',
      }),
    },
  };
}

export function hotelApproveWireframeReport(
  state: WireframeState,
  reportId: string,
  actor = 'mgr_demo_hotel'
): WireframeActionResult {
  const targetReport = state.reports.find((r) => r.id === reportId);
  if (targetReport) {
    const activeCrew = state.crew.filter(
      (c) => c.bookingId === targetReport.bookingId && c.status !== 'DECLINED' && c.status !== 'NO_SHOW' && c.status !== 'REPLACED'
    );
    const verifiedOrCheckedIn = activeCrew.filter(
      (c) => c.status === 'CHECKED_IN' || c.status === 'CHECKED_OUT' || c.status === 'VERIFIED' || c.status === 'SETTLED'
    );
    if (verifiedOrCheckedIn.length === 0) {
      const msg = `Approval blocked (${reportId}): no workers checked in or verified for ${targetReport.bookingId}.`;
      return {
        ok: false,
        state: {
          ...state,
          auditLog: appendAudit(state, {
            actor,
            role: 'HOTEL_MANAGER',
            action: `Approval blocked (${reportId})`,
            operationId: 'acceptReport',
            detail: msg,
            tone: 'error',
          }),
        },
        operationId: 'acceptReport',
        message: msg,
      };
    }
  }
  const res = approveBanquetReport(state.reports, reportId, actor);
  if (!res.ok) {
    return {
      ok: false,
      state: {
        ...state,
        auditLog: appendAudit(state, {
          actor,
          role: 'HOTEL_MANAGER',
          action: `Approval blocked (${reportId})`,
          operationId: 'acceptReport',
          detail: res.error,
          tone: 'error',
        }),
      },
      operationId: 'acceptReport',
      message: res.error,
    };
  }
  const approved = res.nextReports.find((r) => r.id === reportId);
  return {
    ok: true,
    operationId: 'acceptReport',
    message: res.supersededId
      ? `Approved ${reportId} — atomically superseded ${res.supersededId}. Billable count: ${res.billableCount}.`
      : `Approved ${reportId}. Billable count: ${res.billableCount}.`,
    state: {
      ...state,
      bookings: state.bookings.map((b) =>
        approved && b.id === approved.bookingId ? { ...b, status: 'APPROVED' } : b
      ),
      reports: res.nextReports,
      e2eStep: approved?.bookingId === 'EVT-204' ? Math.max(state.e2eStep, 8) : state.e2eStep,
      lastOperationId: 'acceptReport',
      auditLog: appendAudit(state, {
        actor,
        role: 'HOTEL_MANAGER',
        action: `Approved ${reportId}`,
        operationId: 'acceptReport',
        detail: res.supersededId
          ? `Atomically superseded ${res.supersededId}. Billable reports = ${res.billableCount}.`
          : `Signed independently. Billable reports = ${res.billableCount}.`,
        tone: 'success',
      }),
    },
  };
}

export function hotelRejectWireframeReport(
  state: WireframeState,
  reportId: string,
  reason = 'Headcount discrepancy flagged by Hotel Manager',
  actor = 'mgr_demo_hotel'
): WireframeActionResult {
  const target = state.reports.find((r) => r.id === reportId);
  if (!target) return { ok: false, state, operationId: 'rejectReport', message: `Report ${reportId} not found.` };
  if (target.status !== 'SUBMITTED') {
    return {
      ok: false,
      state,
      operationId: 'rejectReport',
      message: `Only SUBMITTED reports can be rejected (current: ${target.status}).`,
    };
  }
  return {
    ok: true,
    operationId: 'rejectReport',
    message: `Rejected ${reportId}. Returned to agency for correction.`,
    state: {
      ...state,
      reports: state.reports.map((r) =>
        r.id === reportId ? { ...r, status: 'REJECTED', reviewedBy: actor, note: `${r.note} | Rejected: ${reason}` } : r
      ),
      lastOperationId: 'rejectReport',
      auditLog: appendAudit(state, {
        actor,
        role: 'HOTEL_MANAGER',
        action: `Rejected ${reportId}`,
        operationId: 'rejectReport',
        detail: reason,
        tone: 'warning',
      }),
    },
  };
}

export function hotelRequestV2Correction(
  state: WireframeState,
  reportId: string,
  note = 'Adjusted captain overtime note (+30m verified) — pending v2 sign-off',
  actor = 'mgr_demo_hotel'
): WireframeActionResult {
  const res = issueReportCorrection(state.reports, reportId, (orig, nextVersion, nextId) => ({
    ...orig,
    id: nextId,
    version: nextVersion,
    status: 'SUBMITTED',
    hotelSigned: false,
    softwareQualified: false,
    reviewedBy: undefined,
    note,
    timestampIso: '2026-12-29T09:15:00+05:30',
  }));
  if (!res.ok) {
    return { ok: false, state, operationId: 'supersedeReport', message: res.error };
  }
  const billableAfterDraft = v13CountBillableReports(res.nextReports);
  return {
    ok: true,
    operationId: 'supersedeReport',
    message: `Drafted ${res.replacement.id} (SUBMITTED). Prior ${reportId} stays ACCEPTED (billable count preserved = ${billableAfterDraft}).`,
    state: {
      ...state,
      reports: res.nextReports,
      e2eStep: res.replacement.bookingId === 'EVT-204' ? Math.max(state.e2eStep, 8) : state.e2eStep,
      lastOperationId: 'supersedeReport',
      auditLog: appendAudit(state, {
        actor,
        role: 'HOTEL_MANAGER',
        action: `Requested correction ${res.replacement.id}`,
        operationId: 'supersedeReport',
        detail: `${reportId} remains ACCEPTED until ${res.replacement.id} is approved (billable=${billableAfterDraft}).`,
        tone: 'info',
      }),
    },
  };
}

export function queueOfflinePaperRecord(
  state: WireframeState,
  input: {
    bookingId: string;
    paperRef: string;
    headcount: number;
    note: string;
    idempotencyKey?: string;
  }
): WireframeActionResult {
  const ref = input.paperRef.trim().toUpperCase();
  const count = Math.floor(input.headcount);
  if (!ref) {
    return { ok: false, state, operationId: 'uploadPaperBackupReport', message: 'Paper reference code is required.' };
  }
  if (!Number.isFinite(count) || count < 0 || count > 200) {
    return { ok: false, state, operationId: 'uploadPaperBackupReport', message: 'Paper headcount must be 0–200.' };
  }
  const idempotencyKey = input.idempotencyKey?.trim() || `OFFLINE:${input.bookingId}:${ref}`;
  const fp = computePaperFingerprint({ bookingId: input.bookingId, paperRef: ref, headcount: count, note: input.note });
  const item: OfflinePaperRecord = {
    id: `OFL-${String(state.offlineQueue.length + 1).padStart(3, '0')}`,
    bookingId: input.bookingId,
    paperRef: ref,
    idempotencyKey,
    headcount: count,
    note: input.note.trim() || 'Offline gate register capture',
    payloadFingerprint: fp,
    syncStatus: 'QUEUED',
  };
  return {
    ok: true,
    operationId: 'uploadPaperBackupReport',
    message: `Queued ${item.paperRef} locally for reconnect sync (${item.idempotencyKey}).`,
    state: {
      ...state,
      offlineQueue: [item, ...state.offlineQueue],
      lastOperationId: 'uploadPaperBackupReport',
      auditLog: appendAudit(state, {
        actor: 'clerk_gate_offline',
        role: 'OFFLINE_CLERK',
        action: `Queued offline paper ref ${item.paperRef}`,
        operationId: 'uploadPaperBackupReport',
        detail: `${count} headcount stored locally with SHA-256 fingerprint ${fp.slice(0, 12)}…`,
        tone: 'info',
      }),
    },
  };
}

export function syncOfflinePaperQueue(
  state: WireframeState,
  isOffline: boolean,
  actor = 'clerk_gate_offline'
): WireframeActionResult {
  if (isOffline) {
    return {
      ok: false,
      state,
      operationId: 'uploadPaperBackupReport',
      message: 'Sync paused: client is in OFFLINE mode. Reconnect to flush queued records.',
    };
  }
  const queued = state.offlineQueue.filter((q) => q.syncStatus === 'QUEUED');
  if (queued.length === 0) {
    return {
      ok: false,
      state,
      operationId: 'uploadPaperBackupReport',
      message: 'No QUEUED offline paper records waiting to sync.',
    };
  }

  const nextServerRefs = [...state.serverSyncedRefs];
  let synced = 0;
  let dupes = 0;
  let conflicts = 0;

  const nextQueue = state.offlineQueue.map((item) => {
    if (item.syncStatus !== 'QUEUED') return item;
    const existing = nextServerRefs.find(
      (s) => s.idempotencyKey === item.idempotencyKey || (s.paperRef === item.paperRef && s.idempotencyKey.includes(item.bookingId))
    );
    if (existing) {
      if (existing.payloadFingerprint === item.payloadFingerprint) {
        dupes += 1;
        return { ...item, syncStatus: 'DUPLICATE_SKIPPED' as const, syncedAtIso: '2026-12-28T23:50:00+05:30' };
      }
      conflicts += 1;
      return { ...item, syncStatus: 'CONFLICT' as const };
    }
    nextServerRefs.push({
      paperRef: item.paperRef,
      idempotencyKey: item.idempotencyKey,
      headcount: item.headcount,
      payloadFingerprint: item.payloadFingerprint,
    });
    synced += 1;
    return { ...item, syncStatus: 'SYNCED' as const, syncedAtIso: '2026-12-28T23:50:00+05:30' };
  });

  const summaryMsg = `Sync complete: ${synced} synced, ${dupes} duplicate skipped, ${conflicts} conflict(s) flagged.`;
  return {
    ok: conflicts === 0,
    operationId: 'uploadPaperBackupReport',
    message: summaryMsg,
    state: {
      ...state,
      offlineQueue: nextQueue,
      serverSyncedRefs: nextServerRefs,
      lastOperationId: 'uploadPaperBackupReport',
      auditLog: appendAudit(state, {
        actor,
        role: 'OFFLINE_CLERK',
        action: 'Flushed offline paper queue',
        operationId: 'uploadPaperBackupReport',
        detail: summaryMsg,
        tone: conflicts > 0 ? 'warning' : 'success',
      }),
    },
  };
}

export function resolveOfflinePaperConflict(
  state: WireframeState,
  recordId: string,
  resolution: 'KEEP_SERVER' | 'KEEP_PAPER_V2',
  actor = 'sup_demo_hotel'
): WireframeActionResult {
  const item = state.offlineQueue.find((q) => q.id === recordId);
  if (!item || item.syncStatus !== 'CONFLICT') {
    return { ok: false, state, operationId: 'resolveDispute', message: `Record ${recordId} is not in CONFLICT status.` };
  }
  const nextServerRefs =
    resolution === 'KEEP_PAPER_V2'
      ? state.serverSyncedRefs.map((s) =>
          s.paperRef === item.paperRef || s.idempotencyKey === item.idempotencyKey
            ? { ...s, headcount: item.headcount, payloadFingerprint: item.payloadFingerprint }
            : s
        )
      : state.serverSyncedRefs;

  return {
    ok: true,
    operationId: 'resolveDispute',
    message: `Resolved ${item.paperRef} via ${resolution}.`,
    state: {
      ...state,
      offlineQueue: state.offlineQueue.map((q) =>
        q.id === recordId
          ? {
              ...q,
              syncStatus: 'SYNCED',
              conflictResolution: resolution,
              syncedAtIso: '2026-12-28T23:55:00+05:30',
            }
          : q
      ),
      serverSyncedRefs: nextServerRefs,
      lastOperationId: 'resolveDispute',
      auditLog: appendAudit(state, {
        actor,
        role: 'HOTEL_MANAGER',
        action: `Resolved conflict (${item.paperRef})`,
        operationId: 'resolveDispute',
        detail: `Resolution: ${resolution} (${item.headcount} headcount).`,
        tone: 'success',
      }),
    },
  };
}

export function recordFinanceAdjustment(
  state: WireframeState,
  input: {
    reportId: string;
    type: 'PAYMENT_RECEIPT' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
    amountPaise: Paise;
    note: string;
    actor?: string;
  }
): WireframeActionResult {
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
    return { ok: false, state, operationId: 'createLedgerReversal', message: 'Adjustment amount must be positive integer paise.' };
  }
  const adj: FinanceAdjustment = {
    id: `ADJ-${String(state.adjustments.length + 1).padStart(3, '0')}`,
    reportId: input.reportId,
    type: input.type,
    amountPaise: input.amountPaise,
    note: input.note.trim() || 'Simulated adjustment',
    timestampIso: '2026-12-29T10:00:00+05:30',
  };
  const nextCollected =
    input.type === 'PAYMENT_RECEIPT' ? state.collectedBasePaise + input.amountPaise : state.collectedBasePaise;
  return {
    ok: true,
    operationId: 'createLedgerReversal',
    message: `Recorded simulated ${input.type} ${adj.id}.`,
    state: {
      ...state,
      adjustments: [adj, ...state.adjustments],
      collectedBasePaise: nextCollected,
      lastOperationId: 'createLedgerReversal',
      auditLog: appendAudit(state, {
        actor: input.actor ?? 'fin_demo_hotel',
        role: 'HOTEL_FINANCE',
        action: `Simulated ${input.type} (${adj.id})`,
        operationId: 'createLedgerReversal',
        detail: `${input.reportId} — ${adj.note}`,
        tone: 'info',
      }),
    },
  };
}

export function computeWireframeFinanceSummary(state: WireframeState) {
  const acceptedReports = state.reports.filter((r) => r.status === 'ACCEPTED' && !r.cancelled);
  const billableReportCount = v13CountBillableReports(state.reports);
  const grossShiftBasePaise = acceptedReports.reduce((sum, r) => {
    const b = state.bookings.find((bk) => bk.id === r.bookingId);
    const rate = b?.ratePerShiftPaise ?? INR(1250);
    return sum + r.headcountVerified * rate;
  }, 0);
  const creditNotesPaise = state.adjustments
    .filter((a) => a.type === 'CREDIT_NOTE')
    .reduce((sum, a) => sum + a.amountPaise, 0);
  const debitNotesPaise = state.adjustments
    .filter((a) => a.type === 'DEBIT_NOTE')
    .reduce((sum, a) => sum + a.amountPaise, 0);

  const netInvoicedBasePaise = Math.max(0, grossShiftBasePaise - creditNotesPaise + debitNotesPaise);
  const gstInvoicedPaise = Math.round((netInvoicedBasePaise * 18) / 100);
  const totalInvoicedGrossPaise = netInvoicedBasePaise + gstInvoicedPaise;

  // Cash-basis GST collected tracks actual simulated receipts (separate from invoiced GST!)
  const collectedBaseCapped = Math.min(netInvoicedBasePaise, state.collectedBasePaise);
  const gstCollectedPaise = Math.round((collectedBaseCapped * 18) / 100);
  const gstPendingCollectionPaise = Math.max(0, gstInvoicedPaise - gstCollectedPaise);

  const totalWorkerWagesPaise = state.crew
    .filter((c) => c.status !== 'NO_SHOW' && c.status !== 'DECLINED' && c.status !== 'REPLACED')
    .reduce((sum, c) => sum + c.wagePaise, 0);

  return {
    acceptedReports,
    billableReportCount,
    netInvoicedBasePaise,
    gstInvoicedPaise,
    totalInvoicedGrossPaise,
    collectedBasePaise: collectedBaseCapped,
    gstCollectedPaise,
    gstPendingCollectionPaise,
    totalWorkerWagesPaise,
    workerSoftwareFeePaise: workerSoftwareFeePaise() as 0,
  };
}

export function buildTallyZohoCsv(state: WireframeState): string {
  const fin = computeWireframeFinanceSummary(state);
  const headers = [
    'Voucher_Type',
    'Report_ID',
    'Booking_ID',
    'Event_Date',
    'Status',
    'Verified_Headcount',
    'Base_ExGST_INR',
    'GST_18_Invoiced_INR',
    'GST_18_Collected_INR',
    'Worker_Software_Fee_INR',
    'Notes',
  ];
  const rows: string[][] = [];

  for (const r of fin.acceptedReports) {
    const b = state.bookings.find((bk) => bk.id === r.bookingId);
    const base = r.headcountVerified * (b?.ratePerShiftPaise ?? INR(1250));
    const gstInv = Math.round((base * 18) / 100);
    const ratio = fin.netInvoicedBasePaise > 0 ? fin.collectedBasePaise / fin.netInvoicedBasePaise : 0;
    const gstCol = Math.round(gstInv * ratio);
    rows.push([
      'SALES_INVOICE',
      r.id,
      r.bookingId,
      r.eventDate,
      r.status,
      String(r.headcountVerified),
      (base / 100).toFixed(2),
      (gstInv / 100).toFixed(2),
      (gstCol / 100).toFixed(2),
      '0.00',
      r.note,
    ]);
  }

  for (const a of state.adjustments) {
    rows.push([
      a.type,
      a.reportId,
      a.id,
      a.timestampIso.slice(0, 10),
      'SIMULATED',
      '0',
      (a.amountPaise / 100).toFixed(2),
      a.type === 'PAYMENT_RECEIPT' ? '0.00' : (Math.round((a.amountPaise * 18) / 100) / 100).toFixed(2),
      a.type === 'PAYMENT_RECEIPT' ? (Math.round((a.amountPaise * 18) / 100) / 100).toFixed(2) : '0.00',
      '0.00',
      a.note,
    ]);
  }

  if (rows.length === 0) {
    rows.push(['EMPTY_PREVIEW', 'NONE', state.activeBookingId, '2026-12-28', 'NO_ACCEPTED_REPORTS', '0', '0.00', '0.00', '0.00', '0.00', 'Approve a report to populate invoice rows']);
  }

  return [headers, ...rows].map((row) => row.map((cell) => neutralizeCsvCell(cell)).join(',')).join('\n');
}

export function markCsvExported(state: WireframeState, actor = 'fin_demo_hotel'): WireframeState {
  return {
    ...state,
    csvExportedCount: state.csvExportedCount + 1,
    e2eStep: state.e2eStep >= 8 ? Math.max(state.e2eStep, 9) : state.e2eStep,
    lastOperationId: 'exportReport',
    auditLog: appendAudit(state, {
      actor,
      role: 'HOTEL_FINANCE',
      action: 'Exported Tally/Zoho CSV',
      operationId: 'exportReport',
      detail: 'RFC-4180 formula-neutralized CSV preview generated (synthetic data only).',
      tone: 'success',
    }),
  };
}

/**
 * Deterministic 10-step 20-Worker Shortage E2E Demo runner.
 * Step 1: 20 requested -> Step 2: 20 assigned -> Step 3: 18 arrived / 2 NO_SHOW ->
 * Step 4: shortage alert -> Step 5: 2 replaced -> Step 6: attendance verified ->
 * Step 7: report submitted -> Step 8: hotel approves v1 + requests v2 (preserves v1) ->
 * Step 9: finance reconciles + partial receipt (invoiced vs collected GST) + CSV ->
 * Step 10: audit closure.
 */
export function runShortageE2EUpToStep(targetStep: number): WireframeState {
  const clamped = Math.max(1, Math.min(10, Math.floor(targetStep)));
  let s = createInitialWireframeState(); // step 1: 20 requested on EVT-204

  if (clamped >= 2) {
    s = assignCrewToBooking(s, 'EVT-204', 20).state;
    s = { ...s, e2eStep: 2 };
  }
  if (clamped >= 3) {
    s = markCrewArrivedAndNoShows(s, 'EVT-204', 2).state;
    s = { ...s, e2eStep: 3 };
  }
  if (clamped >= 4) {
    s = {
      ...s,
      e2eStep: 4,
      lastOperationId: 'getBookingById',
      auditLog: appendAudit(s, {
        actor: 'mgr_demo_hotel',
        role: 'HOTEL_MANAGER',
        action: 'Shortage alert acknowledged (2 short)',
        operationId: 'getBookingById',
        detail: '18/20 arrived; CRW-19 & CRW-20 flagged NO_SHOW. Dispatch alerted.',
        tone: 'warning',
      }),
    };
  }
  if (clamped >= 5) {
    s = replaceNoShows(s, 'EVT-204').state;
    s = { ...s, e2eStep: 5 };
  }
  if (clamped >= 6) {
    s = verifyAllActiveAttendance(s, 'EVT-204').state;
    s = { ...s, e2eStep: 6 };
  }
  if (clamped >= 7) {
    s = submitSignedBookingReport(s, 'EVT-204').state;
    s = { ...s, e2eStep: 7 };
  }
  if (clamped >= 8) {
    s = hotelApproveWireframeReport(s, 'EVT-204-V1').state;
    s = hotelRequestV2Correction(s, 'EVT-204-V1').state;
    s = { ...s, e2eStep: 8 };
  }
  if (clamped >= 9) {
    // Record partial ₹15,000 receipt against ₹25,000 invoiced base to demonstrate invoiced vs collected GST split
    s = recordFinanceAdjustment(s, {
      reportId: 'EVT-204-V1',
      type: 'PAYMENT_RECEIPT',
      amountPaise: INR(15000),
      note: 'Simulated partial NEFT receipt (shows invoiced GST vs collected GST gap)',
    }).state;
    s = markCsvExported(s);
    s = { ...s, e2eStep: 9 };
  }
  if (clamped >= 10) {
    s = {
      ...s,
      bookings: s.bookings.map((b) => (b.id === 'EVT-204' ? { ...b, status: 'CLOSED' } : b)),
      e2eStep: 10,
      lastOperationId: 'getLedgerTrialBalance',
      auditLog: appendAudit(s, {
        actor: 'fin_demo_hotel',
        role: 'HOTEL_FINANCE',
        action: 'E2E audit closure complete',
        operationId: 'getLedgerTrialBalance',
        detail: '20/20 verified (2 replaced), v1 billable preserved while v2 pending, ₹0 worker fee, CSV exported.',
        tone: 'success',
      }),
    };
  }
  return s;
}
