/**
 * AtithiOps V14.32 — Client Session Generation Guard (P1-09) &
 * Zero-Dependency Runtime Response Schema Validators (P1-10)
 *
 * Pure TypeScript module (zero React / DOM / Node dependencies) so it can be
 * shared by ProductShellView and exercised directly in domain unit tests.
 */

export type ClientUserRole = 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN';
export type ClientBookingStatus =
  | 'OPEN'
  | 'ALLOCATED'
  | 'IN_PROGRESS'
  | 'RECONCILING'
  | 'CLOSED'
  | 'CANCELLED';
export type ClientAssignmentStatus = 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'REPLACED';
export type ClientQrPurpose = 'CHECK_IN' | 'CHECK_OUT';
export type ClientReportStatus = 'SUBMITTED' | 'APPROVED' | 'REVISION_REQUESTED';
export type ClientDisputeStatus = 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED' | 'REJECTED';

export interface ClientSessionUser {
  sub: string;
  tenantId: string;
  role: ClientUserRole;
  displayName: string;
  propertyId: string | null;
}

export interface ClientWorkerOption {
  id: string;
  displayName: string;
}

export interface ClientBookingItem {
  id: string;
  tenantId: string;
  buyerUserId: string;
  agencyTenantId: string | null;
  propertyId: string;
  title: string;
  roleCode: string;
  headcount: number;
  startsAt: string;
  endsAt: string;
  status: ClientBookingStatus;
  rowVersion: number;
  createdAt: string;
}

export interface ClientAssignmentItem {
  id: string;
  tenantId: string;
  bookingId: string;
  seatNo: number;
  workerId: string;
  workerUserId: string | null;
  workerName: string;
  status: ClientAssignmentStatus;
  replacesId: string | null;
  rowVersion: number;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  createdAt: string;
}

export interface ClientReportItem {
  id: string;
  tenantId: string;
  bookingId: string;
  revisionNo: number;
  submittedBy: string;
  verifiedHeadcount: number;
  approvedBy: string | null;
  status: ClientReportStatus;
  notes: string;
  createdAt: string;
}

export interface ClientDisputeItem {
  id: string;
  tenantId: string;
  bookingId: string;
  openedBy: string;
  resolvedBy: string | null;
  status: ClientDisputeStatus;
  evidenceNote: string;
  resolutionNote: string | null;
  rowVersion: number;
  createdAt: string;
}

export interface ClientBookingDetail {
  booking: ClientBookingItem;
  assignments: ClientAssignmentItem[];
  reports: ClientReportItem[];
  disputes: ClientDisputeItem[];
  persistenceMode: string;
}

export interface ClientBookingsListResponse {
  items: ClientBookingItem[];
  nextCursor: string | null;
  total: number;
  availableWorkers?: ClientWorkerOption[];
  persistenceMode?: string;
}

export interface ClientLoginResponse {
  token: string;
  audience: string;
  persistenceMode: string;
  user: ClientSessionUser;
}

export interface ClientGateTokenResponse {
  token: string;
  jti: string;
  purpose: ClientQrPurpose;
}

export interface ClientClockResponse {
  clocked: boolean;
  jti: string;
}

export interface ClientBookingMutationResponse {
  booking: ClientBookingItem;
  idempotentReplay?: boolean;
}

export interface ClientReportMutationResponse {
  report: ClientReportItem;
}

export interface ClientAssignmentsMutationResponse {
  assignments: ClientAssignmentItem[];
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: string };

export type SchemaValidator<T> = (payload: unknown) => ValidationResult<T>;

// ---------------------------------------------------------------------------
// P1-09: Monotonic Session Generation + Multi-Request Abort Guard
// ---------------------------------------------------------------------------

export interface SessionGenGuard {
  /** Current monotonic session generation counter. */
  current(): number;
  /** True only if `gen` still matches the active session generation. */
  isCurrent(gen: number): boolean;
  /**
   * Aborts every in-flight AbortController tied to prior requests and advances
   * the generation counter so stale responses can never mutate new session state.
   */
  invalidate(): number;
  /**
   * Allocates and tracks a new AbortController bound to the current generation.
   * Call `release()` in `finally` to detach completed controllers.
   */
  beginRequest(): { gen: number; controller: AbortController; release: () => void };
  /** Number of currently tracked in-flight requests (useful for tests/diagnostics). */
  inFlightCount(): number;
}

export function createSessionGenGuard(): SessionGenGuard {
  let gen = 1;
  const controllers = new Set<AbortController>();

  return {
    current: () => gen,
    isCurrent: (candidateGen: number) => candidateGen === gen,
    invalidate: () => {
      gen += 1;
      const toAbort = Array.from(controllers);
      controllers.clear();
      for (const c of toAbort) {
        if (!c.signal.aborted) {
          c.abort();
        }
      }
      return gen;
    },
    beginRequest: () => {
      const requestGen = gen;
      const controller = new AbortController();
      controllers.add(controller);
      const release = () => {
        controllers.delete(controller);
      };
      return { gen: requestGen, controller, release };
    },
    inFlightCount: () => controllers.size,
  };
}

// ---------------------------------------------------------------------------
// P1-10: Lightweight Zero-Dependency Runtime Response Schema Validators
// ---------------------------------------------------------------------------

const VALID_ROLES = new Set<ClientUserRole>(['BUYER', 'AGENCY', 'WORKER', 'ADMIN']);
const VALID_BOOKING_STATUSES = new Set<ClientBookingStatus>([
  'OPEN',
  'ALLOCATED',
  'IN_PROGRESS',
  'RECONCILING',
  'CLOSED',
  'CANCELLED',
]);
const VALID_ASSIGNMENT_STATUSES = new Set<ClientAssignmentStatus>([
  'OFFERED',
  'ACCEPTED',
  'DECLINED',
  'REPLACED',
]);
const VALID_QR_PURPOSES = new Set<ClientQrPurpose>(['CHECK_IN', 'CHECK_OUT']);
const VALID_REPORT_STATUSES = new Set<ClientReportStatus>([
  'SUBMITTED',
  'APPROVED',
  'REVISION_REQUESTED',
]);
const VALID_DISPUTE_STATUSES = new Set<ClientDisputeStatus>([
  'OPEN',
  'UNDER_REVIEW',
  'RESOLVED',
  'REJECTED',
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function isString(v: unknown): v is string {
  return typeof v === 'string';
}

function isNullableString(v: unknown): v is string | null {
  return v === null || typeof v === 'string';
}

function isSafeNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

function isSafePosInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
}

export function validateSessionUser(payload: unknown): ValidationResult<ClientSessionUser> {
  if (!isRecord(payload)) return { ok: false, reason: 'Session user payload must be an object.' };
  if (!isNonEmptyString(payload.sub)) return { ok: false, reason: 'Missing valid user.sub.' };
  if (!isNonEmptyString(payload.tenantId)) return { ok: false, reason: 'Missing valid user.tenantId.' };
  if (!isString(payload.role) || !VALID_ROLES.has(payload.role as ClientUserRole)) {
    return { ok: false, reason: 'Invalid user.role enum value.' };
  }
  if (!isNonEmptyString(payload.displayName)) {
    return { ok: false, reason: 'Missing valid user.displayName.' };
  }
  if (payload.propertyId !== undefined && !isNullableString(payload.propertyId)) {
    return { ok: false, reason: 'Invalid user.propertyId value.' };
  }
  return {
    ok: true,
    value: {
      sub: payload.sub,
      tenantId: payload.tenantId,
      role: payload.role as ClientUserRole,
      displayName: payload.displayName,
      propertyId: (payload.propertyId ?? null) as string | null,
    },
  };
}

export function validateLoginResponse(payload: unknown): ValidationResult<ClientLoginResponse> {
  if (!isRecord(payload)) return { ok: false, reason: 'Login response must be an object.' };
  if (!isNonEmptyString(payload.token)) return { ok: false, reason: 'Missing session token in login response.' };
  if (!isNonEmptyString(payload.audience)) return { ok: false, reason: 'Missing audience in login response.' };
  if (!isNonEmptyString(payload.persistenceMode)) {
    return { ok: false, reason: 'Missing persistenceMode in login response.' };
  }
  const userCheck = validateSessionUser(payload.user);
  if (!userCheck.ok) return { ok: false, reason: `Login user invalid: ${userCheck.reason}` };
  return {
    ok: true,
    value: {
      token: payload.token,
      audience: payload.audience,
      persistenceMode: payload.persistenceMode,
      user: userCheck.value,
    },
  };
}

export function validateBookingItem(payload: unknown): ValidationResult<ClientBookingItem> {
  if (!isRecord(payload)) return { ok: false, reason: 'Booking item must be an object.' };
  if (!isNonEmptyString(payload.id)) return { ok: false, reason: 'Missing booking.id.' };
  if (!isNonEmptyString(payload.tenantId)) return { ok: false, reason: 'Missing booking.tenantId.' };
  if (!isNonEmptyString(payload.buyerUserId)) return { ok: false, reason: 'Missing booking.buyerUserId.' };
  if (!isNullableString(payload.agencyTenantId)) {
    return { ok: false, reason: 'Invalid booking.agencyTenantId.' };
  }
  if (!isNonEmptyString(payload.propertyId)) return { ok: false, reason: 'Missing booking.propertyId.' };
  if (!isString(payload.title)) return { ok: false, reason: 'Missing booking.title.' };
  if (!isNonEmptyString(payload.roleCode)) return { ok: false, reason: 'Missing booking.roleCode.' };
  if (!isSafePosInt(payload.headcount)) return { ok: false, reason: 'Invalid booking.headcount.' };
  if (!isNonEmptyString(payload.startsAt) || !isNonEmptyString(payload.endsAt)) {
    return { ok: false, reason: 'Missing booking start/end timestamps.' };
  }
  if (!isString(payload.status) || !VALID_BOOKING_STATUSES.has(payload.status as ClientBookingStatus)) {
    return { ok: false, reason: 'Invalid booking.status enum.' };
  }
  if (!isSafePosInt(payload.rowVersion)) return { ok: false, reason: 'Invalid booking.rowVersion.' };
  if (!isNonEmptyString(payload.createdAt)) return { ok: false, reason: 'Missing booking.createdAt.' };
  return { ok: true, value: payload as unknown as ClientBookingItem };
}

function validateAssignmentItem(payload: unknown): ValidationResult<ClientAssignmentItem> {
  if (!isRecord(payload)) return { ok: false, reason: 'Assignment item must be an object.' };
  if (!isNonEmptyString(payload.id)) return { ok: false, reason: 'Missing assignment.id.' };
  if (!isNonEmptyString(payload.tenantId)) return { ok: false, reason: 'Missing assignment.tenantId.' };
  if (!isNonEmptyString(payload.bookingId)) return { ok: false, reason: 'Missing assignment.bookingId.' };
  if (!isSafePosInt(payload.seatNo)) return { ok: false, reason: 'Invalid assignment.seatNo.' };
  if (!isNonEmptyString(payload.workerId)) return { ok: false, reason: 'Missing assignment.workerId.' };
  if (!isNullableString(payload.workerUserId)) return { ok: false, reason: 'Invalid assignment.workerUserId.' };
  if (!isString(payload.workerName)) return { ok: false, reason: 'Missing assignment.workerName.' };
  if (
    !isString(payload.status) ||
    !VALID_ASSIGNMENT_STATUSES.has(payload.status as ClientAssignmentStatus)
  ) {
    return { ok: false, reason: 'Invalid assignment.status enum.' };
  }
  if (!isNullableString(payload.replacesId)) return { ok: false, reason: 'Invalid assignment.replacesId.' };
  if (!isSafePosInt(payload.rowVersion)) return { ok: false, reason: 'Invalid assignment.rowVersion.' };
  if (!isNullableString(payload.checkedInAt) || !isNullableString(payload.checkedOutAt)) {
    return { ok: false, reason: 'Invalid assignment attendance timestamps.' };
  }
  if (!isNonEmptyString(payload.createdAt)) return { ok: false, reason: 'Missing assignment.createdAt.' };
  return { ok: true, value: payload as unknown as ClientAssignmentItem };
}

function validateReportItem(payload: unknown): ValidationResult<ClientReportItem> {
  if (!isRecord(payload)) return { ok: false, reason: 'Report item must be an object.' };
  if (!isNonEmptyString(payload.id)) return { ok: false, reason: 'Missing report.id.' };
  if (!isNonEmptyString(payload.tenantId)) return { ok: false, reason: 'Missing report.tenantId.' };
  if (!isNonEmptyString(payload.bookingId)) return { ok: false, reason: 'Missing report.bookingId.' };
  if (!isSafePosInt(payload.revisionNo)) return { ok: false, reason: 'Invalid report.revisionNo.' };
  if (!isNonEmptyString(payload.submittedBy)) return { ok: false, reason: 'Missing report.submittedBy.' };
  if (!isSafeNonNegInt(payload.verifiedHeadcount)) {
    return { ok: false, reason: 'Invalid report.verifiedHeadcount.' };
  }
  if (!isNullableString(payload.approvedBy)) return { ok: false, reason: 'Invalid report.approvedBy.' };
  if (!isString(payload.status) || !VALID_REPORT_STATUSES.has(payload.status as ClientReportStatus)) {
    return { ok: false, reason: 'Invalid report.status enum.' };
  }
  if (!isString(payload.notes)) return { ok: false, reason: 'Missing report.notes.' };
  if (!isNonEmptyString(payload.createdAt)) return { ok: false, reason: 'Missing report.createdAt.' };
  return { ok: true, value: payload as unknown as ClientReportItem };
}

function validateDisputeItem(payload: unknown): ValidationResult<ClientDisputeItem> {
  if (!isRecord(payload)) return { ok: false, reason: 'Dispute item must be an object.' };
  if (!isNonEmptyString(payload.id)) return { ok: false, reason: 'Missing dispute.id.' };
  if (!isNonEmptyString(payload.tenantId)) return { ok: false, reason: 'Missing dispute.tenantId.' };
  if (!isNonEmptyString(payload.bookingId)) return { ok: false, reason: 'Missing dispute.bookingId.' };
  if (!isNonEmptyString(payload.openedBy)) return { ok: false, reason: 'Missing dispute.openedBy.' };
  if (!isNullableString(payload.resolvedBy)) return { ok: false, reason: 'Invalid dispute.resolvedBy.' };
  if (!isString(payload.status) || !VALID_DISPUTE_STATUSES.has(payload.status as ClientDisputeStatus)) {
    return { ok: false, reason: 'Invalid dispute.status enum.' };
  }
  if (!isString(payload.evidenceNote)) return { ok: false, reason: 'Missing dispute.evidenceNote.' };
  if (!isNullableString(payload.resolutionNote)) {
    return { ok: false, reason: 'Invalid dispute.resolutionNote.' };
  }
  if (!isSafePosInt(payload.rowVersion)) return { ok: false, reason: 'Invalid dispute.rowVersion.' };
  if (!isNonEmptyString(payload.createdAt)) return { ok: false, reason: 'Missing dispute.createdAt.' };
  return { ok: true, value: payload as unknown as ClientDisputeItem };
}

export function validateBookingsListResponse(
  payload: unknown
): ValidationResult<ClientBookingsListResponse> {
  if (!isRecord(payload)) return { ok: false, reason: 'Bookings list response must be an object.' };
  if (!Array.isArray(payload.items)) return { ok: false, reason: 'Bookings list missing items array.' };
  for (let i = 0; i < payload.items.length; i += 1) {
    const check = validateBookingItem(payload.items[i]);
    if (!check.ok) return { ok: false, reason: `items[${i}] invalid: ${check.reason}` };
  }
  if (!isNullableString(payload.nextCursor)) {
    return { ok: false, reason: 'Bookings list nextCursor must be string or null.' };
  }
  if (!isSafeNonNegInt(payload.total)) {
    return { ok: false, reason: 'Bookings list total must be a non-negative integer.' };
  }
  if (payload.availableWorkers !== undefined) {
    if (!Array.isArray(payload.availableWorkers)) {
      return { ok: false, reason: 'availableWorkers must be an array.' };
    }
    for (let i = 0; i < payload.availableWorkers.length; i += 1) {
      const w = payload.availableWorkers[i];
      if (!isRecord(w) || !isNonEmptyString(w.id) || !isString(w.displayName)) {
        return { ok: false, reason: `availableWorkers[${i}] invalid.` };
      }
    }
  }
  if (payload.persistenceMode !== undefined && !isNonEmptyString(payload.persistenceMode)) {
    return { ok: false, reason: 'persistenceMode must be a non-empty string.' };
  }
  return { ok: true, value: payload as unknown as ClientBookingsListResponse };
}

export function validateBookingDetailResponse(
  payload: unknown
): ValidationResult<ClientBookingDetail> {
  if (!isRecord(payload)) return { ok: false, reason: 'Booking detail response must be an object.' };
  const bookingCheck = validateBookingItem(payload.booking);
  if (!bookingCheck.ok) return { ok: false, reason: `booking invalid: ${bookingCheck.reason}` };
  if (!Array.isArray(payload.assignments)) {
    return { ok: false, reason: 'Booking detail missing assignments array.' };
  }
  for (let i = 0; i < payload.assignments.length; i += 1) {
    const check = validateAssignmentItem(payload.assignments[i]);
    if (!check.ok) return { ok: false, reason: `assignments[${i}] invalid: ${check.reason}` };
  }
  if (!Array.isArray(payload.reports)) {
    return { ok: false, reason: 'Booking detail missing reports array.' };
  }
  for (let i = 0; i < payload.reports.length; i += 1) {
    const check = validateReportItem(payload.reports[i]);
    if (!check.ok) return { ok: false, reason: `reports[${i}] invalid: ${check.reason}` };
  }
  if (!Array.isArray(payload.disputes)) {
    return { ok: false, reason: 'Booking detail missing disputes array.' };
  }
  for (let i = 0; i < payload.disputes.length; i += 1) {
    const check = validateDisputeItem(payload.disputes[i]);
    if (!check.ok) return { ok: false, reason: `disputes[${i}] invalid: ${check.reason}` };
  }
  if (!isNonEmptyString(payload.persistenceMode)) {
    return { ok: false, reason: 'Booking detail missing persistenceMode.' };
  }
  return { ok: true, value: payload as unknown as ClientBookingDetail };
}

export function validateBookingMutationResponse(
  payload: unknown
): ValidationResult<ClientBookingMutationResponse> {
  if (!isRecord(payload)) return { ok: false, reason: 'Booking mutation response must be an object.' };
  const check = validateBookingItem(payload.booking);
  if (!check.ok) return { ok: false, reason: `booking invalid: ${check.reason}` };
  return { ok: true, value: payload as unknown as ClientBookingMutationResponse };
}

export function validateGateTokenResponse(
  payload: unknown
): ValidationResult<ClientGateTokenResponse> {
  if (!isRecord(payload)) return { ok: false, reason: 'Gate token response must be an object.' };
  if (!isNonEmptyString(payload.token)) return { ok: false, reason: 'Missing QR token.' };
  if (!isNonEmptyString(payload.jti)) return { ok: false, reason: 'Missing QR jti.' };
  if (!isString(payload.purpose) || !VALID_QR_PURPOSES.has(payload.purpose as ClientQrPurpose)) {
    return { ok: false, reason: 'Invalid QR purpose enum.' };
  }
  return { ok: true, value: payload as unknown as ClientGateTokenResponse };
}

export function validateClockResponse(payload: unknown): ValidationResult<ClientClockResponse> {
  if (!isRecord(payload)) return { ok: false, reason: 'Clock response must be an object.' };
  if (typeof payload.clocked !== 'boolean') return { ok: false, reason: 'Missing clocked boolean.' };
  if (!isNonEmptyString(payload.jti)) return { ok: false, reason: 'Missing clock jti.' };
  return { ok: true, value: payload as unknown as ClientClockResponse };
}

export function validateReportMutationResponse(
  payload: unknown
): ValidationResult<ClientReportMutationResponse> {
  if (!isRecord(payload)) return { ok: false, reason: 'Report mutation response must be an object.' };
  const check = validateReportItem(payload.report);
  if (!check.ok) return { ok: false, reason: `report invalid: ${check.reason}` };
  return { ok: true, value: payload as unknown as ClientReportMutationResponse };
}

export function validateAssignmentsMutationResponse(
  payload: unknown
): ValidationResult<ClientAssignmentsMutationResponse> {
  if (!isRecord(payload)) return { ok: false, reason: 'Assignments response must be an object.' };
  if (!Array.isArray(payload.assignments)) {
    return { ok: false, reason: 'Assignments response missing assignments array.' };
  }
  for (let i = 0; i < payload.assignments.length; i += 1) {
    const check = validateAssignmentItem(payload.assignments[i]);
    if (!check.ok) return { ok: false, reason: `assignments[${i}] invalid: ${check.reason}` };
  }
  return { ok: true, value: payload as unknown as ClientAssignmentsMutationResponse };
}

export function validateGenericObjectResponse(
  payload: unknown
): ValidationResult<Record<string, unknown>> {
  if (!isRecord(payload)) return { ok: false, reason: 'Expected JSON object response.' };
  return { ok: true, value: payload };
}
