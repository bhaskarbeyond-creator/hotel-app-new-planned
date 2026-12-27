/**
 * AtithiOps V14.34 — Client Session Generation Guard (P1-09A/B/C),
 * Identity-Bound Draft Protection, Date Validation & Strict Runtime
 * Response Schema Validators (P1-10A/B).
 *
 * Pure TypeScript module (zero React / DOM / Node dependencies) so it can be
 * shared by ProductShellView and exercised directly in domain unit tests.
 */

export type ClientUserRole = 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN';
export type ClientPersistenceMode = 'memory' | 'postgres';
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

export const EXPECTED_PRODUCT_AUDIENCE = 'product-v1' as const;
export const ALLOWED_PERSISTENCE_MODES: ReadonlySet<ClientPersistenceMode> = new Set([
  'memory',
  'postgres',
]);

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
  persistenceMode: ClientPersistenceMode;
}

export interface ClientBookingsListResponse {
  items: ClientBookingItem[];
  nextCursor: string | null;
  total: number;
  availableWorkers?: ClientWorkerOption[];
  persistenceMode?: ClientPersistenceMode;
}

export interface ClientLoginResponse {
  token: string;
  audience: typeof EXPECTED_PRODUCT_AUDIENCE;
  persistenceMode: ClientPersistenceMode;
  user: ClientSessionUser;
}

export interface ClientLogoutResponse {
  loggedOut: true;
  persistenceMode: ClientPersistenceMode;
}

export interface ClientGateTokenResponse {
  token: string;
  jti: string;
  purpose: ClientQrPurpose;
}

export interface ClientClockResponse {
  clocked: true;
  jti: string;
  action?: ClientQrPurpose;
  assignment?: ClientAssignmentItem;
  booking?: ClientBookingItem;
  persistenceMode?: ClientPersistenceMode;
}

export interface ClientBookingMutationResponse {
  booking: ClientBookingItem;
  idempotentReplay?: boolean;
}

export interface ClientAssignmentMutationResponse {
  assignment: ClientAssignmentItem;
  persistenceMode: ClientPersistenceMode;
}

export interface ClientReportMutationResponse {
  report: ClientReportItem;
}

export interface ClientReportReviewResponse {
  report: ClientReportItem;
  booking?: ClientBookingItem;
  persistenceMode: ClientPersistenceMode;
}

export interface ClientDisputeMutationResponse {
  dispute: ClientDisputeItem;
  persistenceMode: ClientPersistenceMode;
}

export interface ClientAssignmentsMutationResponse {
  assignments: ClientAssignmentItem[];
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: string };

export type SchemaValidator<T> = (payload: unknown) => ValidationResult<T>;

// ---------------------------------------------------------------------------
// P1-09A: Identity-Bound Draft Preservation
// ---------------------------------------------------------------------------

export interface DraftOwnerIdentity {
  userId: string;
  tenantId: string;
}

export interface PreservedDraftEnvelope<T> {
  owner: DraftOwnerIdentity;
  draft: T;
}

/**
 * Preserved drafts may ONLY be restored or kept when the next authenticated
 * session matches both `userId` and `tenantId` (case-insensitive exact match).
 * Returns `false` if either identity is missing or differs.
 */
export function shouldPreserveDraftForIdentity(
  preservedOwner: DraftOwnerIdentity | null | undefined,
  nextOwner: DraftOwnerIdentity | null | undefined
): boolean {
  if (!preservedOwner || !nextOwner) return false;
  const pUser = preservedOwner.userId.trim().toLowerCase();
  const pTenant = preservedOwner.tenantId.trim().toLowerCase();
  const nUser = nextOwner.userId.trim().toLowerCase();
  const nTenant = nextOwner.tenantId.trim().toLowerCase();
  if (!pUser || !pTenant || !nUser || !nTenant) return false;
  return pUser === nUser && pTenant === nTenant;
}

// ---------------------------------------------------------------------------
// P1-09B: Monotonic Session Generation + Multi-Request Abort Guard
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
// P1-09C: Same-Session Detail Request Race Guard
// ---------------------------------------------------------------------------

export interface DetailRequestTracker {
  /** Cancels any previous in-flight detail fetch and starts a new sequence slot. */
  begin(): { seq: number; controller: AbortController; release: () => void };
  /** True only if `seq` is still the latest detail request issued. */
  isLatest(seq: number): boolean;
  /** Cancels the currently active detail fetch and invalidates its sequence slot. */
  cancel(): void;
  /** Current sequence number (monotonic). */
  currentSeq(): number;
}

export function createDetailRequestTracker(): DetailRequestTracker {
  let seq = 0;
  let activeController: AbortController | null = null;

  return {
    begin: () => {
      if (activeController && !activeController.signal.aborted) {
        activeController.abort();
      }
      seq += 1;
      const requestSeq = seq;
      const controller = new AbortController();
      activeController = controller;
      const release = () => {
        if (activeController === controller) {
          activeController = null;
        }
      };
      return { seq: requestSeq, controller, release };
    },
    isLatest: (candidateSeq: number) => candidateSeq === seq,
    cancel: () => {
      seq += 1;
      if (activeController && !activeController.signal.aborted) {
        activeController.abort();
      }
      activeController = null;
    },
    currentSeq: () => seq,
  };
}

// ---------------------------------------------------------------------------
// P2-03: Booking Date Range Validation (never throws RangeError)
// ---------------------------------------------------------------------------

export type BookingDateValidationResult =
  | { ok: true; startsAtIso: string; endsAtIso: string }
  | { ok: false; reason: string };

export function validateBookingDateRange(
  startsAtRaw: string,
  endsAtRaw: string
): BookingDateValidationResult {
  const startTrimmed = startsAtRaw.trim();
  const endTrimmed = endsAtRaw.trim();
  if (!startTrimmed || !endTrimmed) {
    return { ok: false, reason: 'Both start and end date/time values are required.' };
  }
  const startMs = Date.parse(startTrimmed);
  if (!Number.isFinite(startMs)) {
    return { ok: false, reason: 'Start date/time is invalid. Please pick a valid date and time.' };
  }
  const endMs = Date.parse(endTrimmed);
  if (!Number.isFinite(endMs)) {
    return { ok: false, reason: 'End date/time is invalid. Please pick a valid date and time.' };
  }
  if (endMs <= startMs) {
    return { ok: false, reason: 'End date/time must be strictly after the start date/time.' };
  }
  return {
    ok: true,
    startsAtIso: new Date(startMs).toISOString(),
    endsAtIso: new Date(endMs).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// P1-10A/B: Strict Zero-Dependency Runtime Response Schema Validators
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

function isPersistenceMode(v: unknown): v is ClientPersistenceMode {
  return typeof v === 'string' && ALLOWED_PERSISTENCE_MODES.has(v as ClientPersistenceMode);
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
  if (payload.audience !== EXPECTED_PRODUCT_AUDIENCE) {
    return {
      ok: false,
      reason: `Unexpected token audience; expected "${EXPECTED_PRODUCT_AUDIENCE}".`,
    };
  }
  if (!isPersistenceMode(payload.persistenceMode)) {
    return {
      ok: false,
      reason: 'Invalid persistenceMode in login response; expected "memory" or "postgres".',
    };
  }
  const userCheck = validateSessionUser(payload.user);
  if (!userCheck.ok) return { ok: false, reason: `Login user invalid: ${userCheck.reason}` };
  return {
    ok: true,
    value: {
      token: payload.token,
      audience: EXPECTED_PRODUCT_AUDIENCE,
      persistenceMode: payload.persistenceMode,
      user: userCheck.value,
    },
  };
}

export function validateLogoutResponse(payload: unknown): ValidationResult<ClientLogoutResponse> {
  if (!isRecord(payload)) return { ok: false, reason: 'Logout response must be an object.' };
  if (payload.loggedOut !== true) {
    return { ok: false, reason: 'Logout response must include loggedOut: true.' };
  }
  if (!isPersistenceMode(payload.persistenceMode)) {
    return {
      ok: false,
      reason: 'Invalid persistenceMode in logout response; expected "memory" or "postgres".',
    };
  }
  return {
    ok: true,
    value: {
      loggedOut: true,
      persistenceMode: payload.persistenceMode,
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

export function validateAssignmentItem(payload: unknown): ValidationResult<ClientAssignmentItem> {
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

export function validateReportItem(payload: unknown): ValidationResult<ClientReportItem> {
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

export function validateDisputeItem(payload: unknown): ValidationResult<ClientDisputeItem> {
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
  if (payload.persistenceMode !== undefined && !isPersistenceMode(payload.persistenceMode)) {
    return { ok: false, reason: 'persistenceMode must be "memory" or "postgres".' };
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
  if (!isPersistenceMode(payload.persistenceMode)) {
    return { ok: false, reason: 'Booking detail persistenceMode must be "memory" or "postgres".' };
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

export function validateAssignmentMutationResponse(
  payload: unknown
): ValidationResult<ClientAssignmentMutationResponse> {
  if (!isRecord(payload)) return { ok: false, reason: 'Assignment mutation response must be an object.' };
  const check = validateAssignmentItem(payload.assignment);
  if (!check.ok) return { ok: false, reason: `assignment invalid: ${check.reason}` };
  if (!isPersistenceMode(payload.persistenceMode)) {
    return { ok: false, reason: 'Assignment mutation persistenceMode must be "memory" or "postgres".' };
  }
  return {
    ok: true,
    value: {
      assignment: check.value,
      persistenceMode: payload.persistenceMode,
    },
  };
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
  if (payload.clocked !== true) {
    return { ok: false, reason: 'Clock response must confirm clocked: true.' };
  }
  if (!isNonEmptyString(payload.jti)) return { ok: false, reason: 'Missing clock jti.' };
  if (
    payload.action !== undefined &&
    (!isString(payload.action) || !VALID_QR_PURPOSES.has(payload.action as ClientQrPurpose))
  ) {
    return { ok: false, reason: 'Invalid clock action enum; expected CHECK_IN or CHECK_OUT.' };
  }
  if (payload.assignment !== undefined) {
    const aCheck = validateAssignmentItem(payload.assignment);
    if (!aCheck.ok) return { ok: false, reason: `clock assignment invalid: ${aCheck.reason}` };
  }
  if (payload.booking !== undefined) {
    const bCheck = validateBookingItem(payload.booking);
    if (!bCheck.ok) return { ok: false, reason: `clock booking invalid: ${bCheck.reason}` };
  }
  if (payload.persistenceMode !== undefined && !isPersistenceMode(payload.persistenceMode)) {
    return { ok: false, reason: 'Clock persistenceMode must be "memory" or "postgres".' };
  }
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

export function validateReportReviewResponse(
  payload: unknown
): ValidationResult<ClientReportReviewResponse> {
  if (!isRecord(payload)) return { ok: false, reason: 'Report review response must be an object.' };
  const reportCheck = validateReportItem(payload.report);
  if (!reportCheck.ok) return { ok: false, reason: `report invalid: ${reportCheck.reason}` };
  let booking: ClientBookingItem | undefined;
  if (payload.booking !== undefined) {
    const bookingCheck = validateBookingItem(payload.booking);
    if (!bookingCheck.ok) return { ok: false, reason: `booking invalid: ${bookingCheck.reason}` };
    booking = bookingCheck.value;
  }
  if (!isPersistenceMode(payload.persistenceMode)) {
    return { ok: false, reason: 'Report review persistenceMode must be "memory" or "postgres".' };
  }
  return {
    ok: true,
    value: {
      report: reportCheck.value,
      ...(booking ? { booking } : {}),
      persistenceMode: payload.persistenceMode,
    },
  };
}

export function validateDisputeMutationResponse(
  payload: unknown
): ValidationResult<ClientDisputeMutationResponse> {
  if (!isRecord(payload)) return { ok: false, reason: 'Dispute mutation response must be an object.' };
  const check = validateDisputeItem(payload.dispute);
  if (!check.ok) return { ok: false, reason: `dispute invalid: ${check.reason}` };
  if (!isPersistenceMode(payload.persistenceMode)) {
    return { ok: false, reason: 'Dispute mutation persistenceMode must be "memory" or "postgres".' };
  }
  return {
    ok: true,
    value: {
      dispute: check.value,
      persistenceMode: payload.persistenceMode,
    },
  };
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
