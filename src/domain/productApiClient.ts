/**
 * AtithiOps V14.36 — Client Session Generation Guard (P1-09A/B/C),
 * Identity-Bound Draft Protection, Date Validation & `zod/mini` Runtime
 * Response Schema Validators (P1-10A/B).
 *
 * Pure TypeScript module (zero React / DOM / Node dependencies) so it can be
 * shared by ProductShellView and exercised directly in domain unit tests.
 */

import * as z from 'zod/mini';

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
  token?: string;
  csrfToken?: string | null;
  expiresAt?: string;
  idleExpiresAt?: string | null;
  absoluteExpiresAt?: string | null;
  audience: typeof EXPECTED_PRODUCT_AUDIENCE;
  persistenceMode: ClientPersistenceMode;
  user: ClientSessionUser;
}

export type ClientSessionProbeResponse =
  | {
      authenticated: true;
      authMethod?: 'cookie' | 'bearer';
      csrfToken: string | null;
      expiresAt?: string | null;
      idleExpiresAt?: string | null;
      absoluteExpiresAt?: string | null;
      audience: typeof EXPECTED_PRODUCT_AUDIENCE;
      persistenceMode: ClientPersistenceMode;
      user: ClientSessionUser;
    }
  | {
      authenticated: false;
      user?: null;
      csrfToken?: null;
    };

// Non-secret sentinel marker indicating an active HttpOnly cookie session
// without holding any raw Bearer or session secret in JS memory.
export const COOKIE_SESSION_MARKER = 'cookie-session' as const;

export function isCookieSessionMarker(value: string | null | undefined): boolean {
  return value === COOKIE_SESSION_MARKER;
}

let inMemoryCsrfToken: string | null = null;

export function setClientCsrfToken(token: string | null | undefined): void {
  const trimmed = typeof token === 'string' ? token.trim() : '';
  inMemoryCsrfToken = trimmed.length > 0 ? trimmed : null;
}

export function getClientCsrfToken(): string | null {
  return inMemoryCsrfToken;
}

export function clearClientCsrfToken(): void {
  inMemoryCsrfToken = null;
}

export function isStateChangingMethod(method?: string): boolean {
  const upper = (method ?? 'GET').trim().toUpperCase();
  return upper === 'POST' || upper === 'PUT' || upper === 'PATCH' || upper === 'DELETE';
}

export function buildCookieRequestHeaders(options: {
  method?: string;
  csrfToken?: string | null;
  includeCsrf?: boolean;
  hasJsonBody?: boolean;
  extraHeaders?: Record<string, string>;
}): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.extraHeaders ?? {}),
  };
  if (options.hasJsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  const activeCsrf =
    options.csrfToken !== undefined ? options.csrfToken : getClientCsrfToken();
  if (
    options.includeCsrf !== false &&
    isStateChangingMethod(options.method) &&
    typeof activeCsrf === 'string' &&
    activeCsrf.trim().length > 0
  ) {
    headers['X-CSRF-Token'] = activeCsrf.trim();
  }
  return headers;
}

export interface ClientLogoutResponse {
  loggedOut: true;
  persistenceMode: ClientPersistenceMode;
}

export type ClientActiveSessionScope = 'self' | 'tenant';

export interface ClientActiveSessionItem {
  sessionRef: string;
  userId: string;
  // Batch 9 (`84b8caa`) dropped displayName from the server projection (ActiveCookieSessionItem, the in-memory
  // repository and the PG16 SELECT no longer read u.display_name). The client contract has to agree: leaving a
  // REQUIRED displayName here made activeSessionsListResponseSchema reject every real non-empty payload, so the
  // panel rendered "Data unavailable" for all three Batch 9 destinations, and it invited a future edit to
  // re-display the name Batch 9 removed. Sessions are identified by their trailing sessionRef digits instead.
  role: ClientUserRole;
  createdAt: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
  isCurrent: boolean;
}

export interface ClientActiveSessionsListResponse {
  scope: ClientActiveSessionScope;
  sessions: ClientActiveSessionItem[];
  persistenceMode?: ClientPersistenceMode;
}

export interface ClientRevokeSessionResponse {
  revoked: true;
  currentSessionRevoked: boolean;
  sessionRef: string;
  persistenceMode?: ClientPersistenceMode;
}

export interface ClientRevokeOtherSessionsResponse {
  revokedCount: number;
  persistenceMode?: ClientPersistenceMode;
}

export interface ClientAdminUserItem {
  id: string;
  maskedEmail: string;
  displayName: string;
  role: ClientUserRole;
  propertyId: string | null;
  active: boolean;
  createdAt: string;
}

export interface ClientAdminUsersCountsByRole {
  ALL: number;
  ADMIN: number;
  BUYER: number;
  AGENCY: number;
  WORKER: number;
}

export interface ClientAdminUsersListResponse {
  items: ClientAdminUserItem[];
  nextCursor: string | null;
  total: number;
  countsByRole: ClientAdminUsersCountsByRole;
  persistenceMode?: ClientPersistenceMode;
}

export type ClientAdminUserAuditAction =
  | 'USER_SUSPENDED'
  | 'USER_REACTIVATED'
  | 'USER_ROLE_CHANGED';

export interface ClientAdminUserMutationResponse {
  user: ClientAdminUserItem;
  revokedCookieSessions: number;
  revokedBearerSessions: number;
  auditEventId: string;
  auditAction: ClientAdminUserAuditAction;
  persistenceMode?: ClientPersistenceMode;
}

export type ClientAdminUserMutationResult =
  | { ok: true; data: ClientAdminUserMutationResponse }
  | { ok: false; status: number; error: string; message?: string };

export interface ClientGateTokenResponse {
  token: string;
  jti: string;
  purpose: ClientQrPurpose;
  expiresAtMs?: number;
}

export interface ClientClockResponse {
  clocked: true;
  jti: string;
  action: ClientQrPurpose;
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
// P1-09C: Same-Session Detail Request Race Guard & Selection Protection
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

/**
 * Ensures a completing mutation only refreshes detail view for the booking the
 * user is currently viewing, never overriding a newer selection.
 */
export function shouldRefreshBookingSelection(
  targetBookingId: string,
  currentSelectedBookingId: string | null
): boolean {
  if (!targetBookingId || !currentSelectedBookingId) return false;
  return targetBookingId === currentSelectedBookingId;
}

/**
 * V14.37 (`P1-09C`): Strict navigation-generation guard that defeats even an
 * `A -> B -> A` selection sequence while a mutation started on the first `A`
 * visit is still in flight.
 */
export function shouldRefreshSelectionByGen(
  capturedNavGen: number,
  currentNavGen: number,
  targetBookingId: string,
  currentSelectedBookingId: string | null
): boolean {
  if (!Number.isInteger(capturedNavGen) || capturedNavGen !== currentNavGen) {
    return false;
  }
  return shouldRefreshBookingSelection(targetBookingId, currentSelectedBookingId);
}

export interface SelectionNavTracker {
  /** Monotonic generation incremented on every user navigation / reset / unmount. */
  currentGen(): number;
  /** Records navigation to a booking ID and returns the new monotonic generation. */
  navigateTo(bookingId: string | null): number;
  /** Current selected booking ID tracked alongside the generation. */
  currentBookingId(): string | null;
  /** Returns true only if both generation AND booking ID still match. */
  shouldRefresh(capturedGen: number, targetBookingId: string): boolean;
}

export function createSelectionNavTracker(): SelectionNavTracker {
  let navGen = 0;
  let bookingId: string | null = null;
  return {
    currentGen: () => navGen,
    navigateTo: (nextBookingId: string | null) => {
      navGen += 1;
      bookingId = nextBookingId;
      return navGen;
    },
    currentBookingId: () => bookingId,
    shouldRefresh: (capturedGen: number, targetBookingId: string) =>
      shouldRefreshSelectionByGen(capturedGen, navGen, targetBookingId, bookingId),
  };
}

/**
 * V14.38 / V14.39 (`P1-QR-LIFECYCLE-01`, `P2-QR-CONTRACT-01`): A minted QR card
 * may ONLY be marked `REDEEMED` when the server response explicitly confirms BOTH
 * `jti` AND `purpose` (`action`). Never falls back to requested purpose when omitted.
 */
export function shouldMarkQrRedeemed(
  minted: { jti: string; purpose: ClientQrPurpose } | null | undefined,
  confirmedJti: string,
  confirmedPurpose: ClientQrPurpose | null | undefined
): boolean {
  if (!minted || typeof minted.jti !== 'string' || typeof confirmedJti !== 'string') return false;
  if (minted.jti.length === 0 || confirmedJti.length === 0) return false;
  if (minted.jti.trim() !== minted.jti || confirmedJti.trim() !== confirmedJti) return false;
  if (confirmedPurpose !== 'CHECK_IN' && confirmedPurpose !== 'CHECK_OUT') return false;
  return minted.jti === confirmedJti && minted.purpose === confirmedPurpose;
}

/**
 * V14.40 / V14.41.1 (`P1-QR-CONFIRMATION-01`, `P2-QR-STRICT-01`): Strict server
 * confirmation check for both direct QR clocking and queued offline retry
 * settlement. Compares opaque `jti` values literally (`===`, zero trim coercion)
 * and requires exact match on `action`.
 */
export function isClockConfirmationMatched(
  expected: { jti: string; action: ClientQrPurpose } | null | undefined,
  response: { jti?: string | null; action?: ClientQrPurpose | null } | null | undefined
): boolean {
  if (!expected || !response) return false;
  if (typeof expected.jti !== 'string' || typeof response.jti !== 'string') return false;
  if (expected.jti.length === 0 || response.jti.length === 0) return false;
  if (expected.jti.trim() !== expected.jti || response.jti.trim() !== response.jti) return false;
  if (expected.action !== 'CHECK_IN' && expected.action !== 'CHECK_OUT') return false;
  if (response.action !== 'CHECK_IN' && response.action !== 'CHECK_OUT') return false;
  return response.jti === expected.jti && response.action === expected.action;
}

/**
 * V14.39 (`P1-OFFLINE-01`): Identifies QR-domain application error codes that
 * can be returned with HTTP 401/400/409/422 without meaning the user's bearer
 * session is invalid or expired.
 */
export function isQrDomainErrorCode(errorCode: string): boolean {
  const upper = errorCode.trim().toUpperCase();
  if (!upper) return false;
  return (
    upper === 'INVALID_QR_TOKEN' ||
    upper === 'QR_ALREADY_USED' ||
    upper.startsWith('QR_') ||
    upper.startsWith('INVALID_QR') ||
    upper.includes('QR_TOKEN') ||
    upper.includes('QR_EXPIRED') ||
    upper.includes('QR_INVALID') ||
    upper.includes('QR_ALREADY_USED') ||
    upper.includes('QR_REPLAY')
  );
}

/**
 * V14.39 (`P1-OFFLINE-01`): Determines whether an HTTP error must clear the
 * authenticated user's session. Never logs out the user for `401 INVALID_QR_TOKEN`
 * or other QR-domain errors; clears strictly for genuine auth/session failures.
 */
export function shouldClearSessionFor401(status: number, errorCode: string): boolean {
  if (status !== 401) return false;
  if (isQrDomainErrorCode(errorCode)) return false;
  return true;
}

/**
 * Determines whether an HTTP error must invalidate the active cookie session
 * and prompt draft-preserving re-authentication. Clears on genuine 401 session
 * failures (SESSION_IDLE_TIMEOUT, SESSION_EXPIRED, TOKEN_REVOKED, UNAUTHORIZED)
 * as well as `403 CSRF_INVALID`, while never clearing on QR-domain 401s or
 * ordinary RBAC `403 FORBIDDEN`.
 */
export function shouldClearSessionForAuthError(status: number, errorCode: string): boolean {
  if (shouldClearSessionFor401(status, errorCode)) return true;
  const upper = errorCode.trim().toUpperCase();
  return status === 403 && upper === 'CSRF_INVALID';
}

export function computeSecondsRemainingFromIso(
  expiresAtIso: string | null | undefined,
  nowMs: number = Date.now()
): number | null {
  if (typeof expiresAtIso !== 'string' || !expiresAtIso.trim()) return null;
  const ms = Date.parse(expiresAtIso);
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor((ms - nowMs) / 1000));
}

export function formatReauthBannerMessage(errorCode: string): string {
  const upper = errorCode.trim().toUpperCase();
  if (upper === 'SESSION_IDLE_TIMEOUT') {
    return 'Session timed out due to inactivity (SESSION_IDLE_TIMEOUT). Sign in again to continue.';
  }
  if (upper === 'SESSION_EXPIRED') {
    return 'Session expired (SESSION_EXPIRED). Sign in again to continue.';
  }
  if (upper === 'TOKEN_REVOKED') {
    return 'Session was signed out or revoked (TOKEN_REVOKED). Sign in again to continue.';
  }
  if (upper === 'CSRF_INVALID') {
    return 'Session security token expired or mismatched (CSRF_INVALID). Sign in again to continue.';
  }
  return `Session rejected (${errorCode}). Please sign in again.`;
}

export type OfflineRetryErrorKind =
  | 'AUTH_REQUIRED'
  | 'QR_ALREADY_USED'
  | 'QR_INVALID_OR_EXPIRED'
  | 'TRANSIENT_OR_OTHER';

/**
 * V14.38 / V14.39 (`P1-OFFLINE-01`): Classifies offline-queue retry failures.
 * Checks exact QR-domain codes (`INVALID_QR_TOKEN`, `QR_ALREADY_USED`, etc.)
 * BEFORE checking generic HTTP `401`/`403` status so a bad QR never logs the user out.
 */
export function classifyOfflineRetryError(
  status: number,
  errorCode: string
): OfflineRetryErrorKind {
  const upper = errorCode.trim().toUpperCase();
  if (upper === 'QR_ALREADY_USED' || upper.includes('ALREADY_USED') || upper.includes('REPLAY')) {
    return 'QR_ALREADY_USED';
  }
  // Check exact QR-domain error codes (including 401 INVALID_QR_TOKEN) BEFORE generic 401/403
  if (isQrDomainErrorCode(upper)) {
    return 'QR_INVALID_OR_EXPIRED';
  }
  // Check explicit auth/session error codes and HTTP 401/403 BEFORE generic "EXPIRED" substring
  if (
    status === 401 ||
    status === 403 ||
    upper === 'AUTH_REQUIRED' ||
    upper === 'SESSION_EXPIRED' ||
    upper === 'INVALID_SESSION' ||
    upper === 'UNAUTHORIZED'
  ) {
    return 'AUTH_REQUIRED';
  }
  if (
    upper.includes('EXPIRED') ||
    upper.includes('INVALID_TOKEN') ||
    upper.includes('MALFORMED_TOKEN') ||
    upper.includes('MISMATCH') ||
    upper.includes('SIGNATURE') ||
    status === 400 ||
    status === 422
  ) {
    return 'QR_INVALID_OR_EXPIRED';
  }
  return 'TRANSIENT_OR_OTHER';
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
// P1-10A/B: Strict `zod/mini` Runtime Response Schema Validators
// ---------------------------------------------------------------------------

const nonEmptyStringSchema = z
  .string()
  .check(z.refine((value) => value.trim().length > 0, { message: 'Must be a non-empty string.' }));

const safeNonNegIntSchema = z
  .number()
  .check(
    z.int(),
    z.minimum(0),
    z.refine((n) => Number.isSafeInteger(n), { message: 'Must be a safe non-negative integer.' })
  );

const safePosIntSchema = z
  .number()
  .check(
    z.int(),
    z.minimum(1),
    z.refine((n) => Number.isSafeInteger(n), { message: 'Must be a safe positive integer.' })
  );

const userRoleSchema = z.enum(['BUYER', 'AGENCY', 'WORKER', 'ADMIN']);
const persistenceModeSchema = z.enum(['memory', 'postgres']);
const bookingStatusSchema = z.enum([
  'OPEN',
  'ALLOCATED',
  'IN_PROGRESS',
  'RECONCILING',
  'CLOSED',
  'CANCELLED',
]);
const assignmentStatusSchema = z.enum(['OFFERED', 'ACCEPTED', 'DECLINED', 'REPLACED']);
const qrPurposeSchema = z.enum(['CHECK_IN', 'CHECK_OUT']);
const reportStatusSchema = z.enum(['SUBMITTED', 'APPROVED', 'REVISION_REQUESTED']);
const disputeStatusSchema = z.enum(['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED']);

export const sessionUserSchema = z.object({
  sub: nonEmptyStringSchema,
  tenantId: nonEmptyStringSchema,
  role: userRoleSchema,
  displayName: nonEmptyStringSchema,
  propertyId: z.optional(z.nullable(z.string())),
});

export const workerOptionSchema = z.object({
  id: nonEmptyStringSchema,
  displayName: z.string(),
});

export const bookingItemSchema = z.object({
  id: nonEmptyStringSchema,
  tenantId: nonEmptyStringSchema,
  buyerUserId: nonEmptyStringSchema,
  agencyTenantId: z.nullable(z.string()),
  propertyId: nonEmptyStringSchema,
  title: z.string(),
  roleCode: nonEmptyStringSchema,
  headcount: safePosIntSchema,
  startsAt: nonEmptyStringSchema,
  endsAt: nonEmptyStringSchema,
  status: bookingStatusSchema,
  rowVersion: safePosIntSchema,
  createdAt: nonEmptyStringSchema,
});

export const assignmentItemSchema = z.object({
  id: nonEmptyStringSchema,
  tenantId: nonEmptyStringSchema,
  bookingId: nonEmptyStringSchema,
  seatNo: safePosIntSchema,
  workerId: nonEmptyStringSchema,
  workerUserId: z.nullable(z.string()),
  workerName: z.string(),
  status: assignmentStatusSchema,
  replacesId: z.nullable(z.string()),
  rowVersion: safePosIntSchema,
  checkedInAt: z.nullable(z.string()),
  checkedOutAt: z.nullable(z.string()),
  createdAt: nonEmptyStringSchema,
});

export const reportItemSchema = z.object({
  id: nonEmptyStringSchema,
  tenantId: nonEmptyStringSchema,
  bookingId: nonEmptyStringSchema,
  revisionNo: safePosIntSchema,
  submittedBy: nonEmptyStringSchema,
  verifiedHeadcount: safeNonNegIntSchema,
  approvedBy: z.nullable(z.string()),
  status: reportStatusSchema,
  notes: z.string(),
  createdAt: nonEmptyStringSchema,
});

export const disputeItemSchema = z.object({
  id: nonEmptyStringSchema,
  tenantId: nonEmptyStringSchema,
  bookingId: nonEmptyStringSchema,
  openedBy: nonEmptyStringSchema,
  resolvedBy: z.nullable(z.string()),
  status: disputeStatusSchema,
  evidenceNote: z.string(),
  resolutionNote: z.nullable(z.string()),
  rowVersion: safePosIntSchema,
  createdAt: nonEmptyStringSchema,
});

export const loginResponseSchema = z.object({
  token: z.optional(nonEmptyStringSchema),
  csrfToken: z.optional(z.nullable(nonEmptyStringSchema)),
  expiresAt: z.optional(nonEmptyStringSchema),
  idleExpiresAt: z.optional(z.nullable(nonEmptyStringSchema)),
  absoluteExpiresAt: z.optional(z.nullable(nonEmptyStringSchema)),
  audience: z.literal(EXPECTED_PRODUCT_AUDIENCE),
  persistenceMode: persistenceModeSchema,
  user: sessionUserSchema,
});

export const authenticatedSessionProbeSchema = z.object({
  authenticated: z.literal(true),
  authMethod: z.optional(z.enum(['cookie', 'bearer'])),
  csrfToken: z.nullable(nonEmptyStringSchema),
  expiresAt: z.optional(z.nullable(nonEmptyStringSchema)),
  idleExpiresAt: z.optional(z.nullable(nonEmptyStringSchema)),
  absoluteExpiresAt: z.optional(z.nullable(nonEmptyStringSchema)),
  audience: z.literal(EXPECTED_PRODUCT_AUDIENCE),
  persistenceMode: persistenceModeSchema,
  user: sessionUserSchema,
});

export const unauthenticatedSessionProbeSchema = z.object({
  authenticated: z.literal(false),
  user: z.optional(z.null()),
  csrfToken: z.optional(z.null()),
});

export const sessionProbeResponseSchema = z.union([
  authenticatedSessionProbeSchema,
  unauthenticatedSessionProbeSchema,
]);

export const logoutResponseSchema = z.object({
  loggedOut: z.literal(true),
  persistenceMode: persistenceModeSchema,
});

const sessionRefSchema = z
  .string()
  .check(
    z.refine((value) => /^sess_[0-9a-f]{8,16}$/.test(value), {
      message: 'Session reference must be masked (sess_xxxxxxxxxxxxxxxx).',
    })
  );

export const activeSessionItemSchema = z.object({
  sessionRef: sessionRefSchema,
  userId: nonEmptyStringSchema,
  // No displayName: the Batch 9 zero-PII projection never sends one, and a required PII key here fails closed on
  // every real payload. See ClientActiveSessionItem above for the full reason.
  role: userRoleSchema,
  createdAt: nonEmptyStringSchema,
  lastSeenAt: nonEmptyStringSchema,
  idleExpiresAt: nonEmptyStringSchema,
  absoluteExpiresAt: nonEmptyStringSchema,
  isCurrent: z.boolean(),
});

export const activeSessionsListResponseSchema = z.object({
  scope: z.enum(['self', 'tenant']),
  sessions: z.array(activeSessionItemSchema),
  persistenceMode: z.optional(persistenceModeSchema),
});

export const revokeSessionResponseSchema = z.object({
  revoked: z.literal(true),
  currentSessionRevoked: z.boolean(),
  sessionRef: sessionRefSchema,
  persistenceMode: z.optional(persistenceModeSchema),
});

export const revokeOtherSessionsResponseSchema = z.object({
  revokedCount: safeNonNegIntSchema,
  persistenceMode: z.optional(persistenceModeSchema),
});

export const adminUserItemSchema = z.object({
  id: nonEmptyStringSchema,
  maskedEmail: nonEmptyStringSchema,
  displayName: nonEmptyStringSchema,
  role: userRoleSchema,
  propertyId: z.nullable(z.string()),
  active: z.boolean(),
  createdAt: nonEmptyStringSchema,
});

export const adminUsersCountsByRoleSchema = z.object({
  ALL: safeNonNegIntSchema,
  ADMIN: safeNonNegIntSchema,
  BUYER: safeNonNegIntSchema,
  AGENCY: safeNonNegIntSchema,
  WORKER: safeNonNegIntSchema,
});

export const adminUsersListResponseSchema = z.object({
  items: z.array(adminUserItemSchema),
  nextCursor: z.nullable(z.string()),
  total: safeNonNegIntSchema,
  countsByRole: adminUsersCountsByRoleSchema,
  persistenceMode: z.optional(persistenceModeSchema),
});

export const adminUserMutationResponseSchema = z.object({
  user: adminUserItemSchema,
  revokedCookieSessions: safeNonNegIntSchema,
  revokedBearerSessions: safeNonNegIntSchema,
  auditEventId: nonEmptyStringSchema,
  auditAction: z.enum(['USER_SUSPENDED', 'USER_REACTIVATED', 'USER_ROLE_CHANGED']),
  persistenceMode: z.optional(persistenceModeSchema),
});

export const bookingsListResponseSchema = z.object({
  items: z.array(bookingItemSchema),
  nextCursor: z.nullable(z.string()),
  total: safeNonNegIntSchema,
  availableWorkers: z.optional(z.array(workerOptionSchema)),
  persistenceMode: z.optional(persistenceModeSchema),
});

export const bookingDetailResponseSchema = z.object({
  booking: bookingItemSchema,
  assignments: z.array(assignmentItemSchema),
  reports: z.array(reportItemSchema),
  disputes: z.array(disputeItemSchema),
  persistenceMode: persistenceModeSchema,
});

export const bookingMutationResponseSchema = z.object({
  booking: bookingItemSchema,
  idempotentReplay: z.optional(z.boolean()),
});

export const assignmentMutationResponseSchema = z.object({
  assignment: assignmentItemSchema,
  persistenceMode: persistenceModeSchema,
});

export const gateTokenResponseSchema = z.object({
  token: nonEmptyStringSchema,
  jti: nonEmptyStringSchema,
  purpose: qrPurposeSchema,
  expiresAtMs: z.optional(safePosIntSchema),
});

export const clockResponseSchema = z.object({
  clocked: z.literal(true),
  jti: nonEmptyStringSchema,
  action: qrPurposeSchema,
  assignment: z.optional(assignmentItemSchema),
  booking: z.optional(bookingItemSchema),
  persistenceMode: z.optional(persistenceModeSchema),
});

export const reportMutationResponseSchema = z.object({
  report: reportItemSchema,
});

export const reportReviewResponseSchema = z.object({
  report: reportItemSchema,
  booking: z.optional(bookingItemSchema),
  persistenceMode: persistenceModeSchema,
});

export const disputeMutationResponseSchema = z.object({
  dispute: disputeItemSchema,
  persistenceMode: persistenceModeSchema,
});

export const assignmentsMutationResponseSchema = z.object({
  assignments: z.array(assignmentItemSchema),
});

function formatZodError(
  issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>,
  context: string
): string {
  const first = issues[0];
  if (!first) return `${context} failed schema validation.`;
  const pathStr = first.path.length > 0 ? first.path.map(String).join('.') : 'root';
  return `${context} invalid at "${pathStr}": ${first.message}`;
}

function runZodValidator<T>(
  schema: { safeParse(data: unknown): { success: true; data: T } | { success: false; error: { issues: ReadonlyArray<{ path: PropertyKey[]; message: string }> } } },
  payload: unknown,
  context: string
): ValidationResult<T> {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    return { ok: false, reason: formatZodError(parsed.error.issues, context) };
  }
  return { ok: true, value: parsed.data };
}

export function validateSessionUser(payload: unknown): ValidationResult<ClientSessionUser> {
  const res = runZodValidator(sessionUserSchema, payload, 'Session user');
  if (!res.ok) return res;
  return {
    ok: true,
    value: {
      sub: res.value.sub,
      tenantId: res.value.tenantId,
      role: res.value.role,
      displayName: res.value.displayName,
      propertyId: res.value.propertyId ?? null,
    },
  };
}

export function validateLoginResponse(payload: unknown): ValidationResult<ClientLoginResponse> {
  const res = runZodValidator(loginResponseSchema, payload, 'Login response');
  if (!res.ok) return res;
  return {
    ok: true,
    value: {
      ...(res.value.token !== undefined ? { token: res.value.token } : {}),
      ...(res.value.csrfToken !== undefined ? { csrfToken: res.value.csrfToken } : {}),
      ...(res.value.expiresAt !== undefined ? { expiresAt: res.value.expiresAt } : {}),
      ...(res.value.idleExpiresAt !== undefined ? { idleExpiresAt: res.value.idleExpiresAt } : {}),
      ...(res.value.absoluteExpiresAt !== undefined
        ? { absoluteExpiresAt: res.value.absoluteExpiresAt }
        : {}),
      audience: res.value.audience,
      persistenceMode: res.value.persistenceMode,
      user: {
        sub: res.value.user.sub,
        tenantId: res.value.user.tenantId,
        role: res.value.user.role,
        displayName: res.value.user.displayName,
        propertyId: res.value.user.propertyId ?? null,
      },
    },
  };
}

export function validateSessionProbeResponse(
  payload: unknown
): ValidationResult<ClientSessionProbeResponse> {
  const res = runZodValidator(sessionProbeResponseSchema, payload, 'Session probe response');
  if (!res.ok) return res;
  if (!res.value.authenticated) {
    return {
      ok: true,
      value: {
        authenticated: false,
        user: null,
        csrfToken: null,
      },
    };
  }
  return {
    ok: true,
    value: {
      authenticated: true,
      ...(res.value.authMethod !== undefined ? { authMethod: res.value.authMethod } : {}),
      csrfToken: res.value.csrfToken,
      ...(res.value.expiresAt !== undefined ? { expiresAt: res.value.expiresAt } : {}),
      ...(res.value.idleExpiresAt !== undefined ? { idleExpiresAt: res.value.idleExpiresAt } : {}),
      ...(res.value.absoluteExpiresAt !== undefined
        ? { absoluteExpiresAt: res.value.absoluteExpiresAt }
        : {}),
      audience: res.value.audience,
      persistenceMode: res.value.persistenceMode,
      user: {
        sub: res.value.user.sub,
        tenantId: res.value.user.tenantId,
        role: res.value.user.role,
        displayName: res.value.user.displayName,
        propertyId: res.value.user.propertyId ?? null,
      },
    },
  };
}

export function validateLogoutResponse(payload: unknown): ValidationResult<ClientLogoutResponse> {
  return runZodValidator(logoutResponseSchema, payload, 'Logout response');
}

export function validateBookingItem(payload: unknown): ValidationResult<ClientBookingItem> {
  return runZodValidator(bookingItemSchema, payload, 'Booking item');
}

export function validateAssignmentItem(payload: unknown): ValidationResult<ClientAssignmentItem> {
  return runZodValidator(assignmentItemSchema, payload, 'Assignment item');
}

export function validateReportItem(payload: unknown): ValidationResult<ClientReportItem> {
  return runZodValidator(reportItemSchema, payload, 'Report item');
}

export function validateDisputeItem(payload: unknown): ValidationResult<ClientDisputeItem> {
  return runZodValidator(disputeItemSchema, payload, 'Dispute item');
}

export function validateBookingsListResponse(
  payload: unknown
): ValidationResult<ClientBookingsListResponse> {
  return runZodValidator(bookingsListResponseSchema, payload, 'Bookings list response');
}

export function validateBookingDetailResponse(
  payload: unknown
): ValidationResult<ClientBookingDetail> {
  return runZodValidator(bookingDetailResponseSchema, payload, 'Booking detail response');
}

export function validateBookingMutationResponse(
  payload: unknown
): ValidationResult<ClientBookingMutationResponse> {
  return runZodValidator(bookingMutationResponseSchema, payload, 'Booking mutation response');
}

export function validateAssignmentMutationResponse(
  payload: unknown
): ValidationResult<ClientAssignmentMutationResponse> {
  return runZodValidator(assignmentMutationResponseSchema, payload, 'Assignment mutation response');
}

export function validateGateTokenResponse(
  payload: unknown
): ValidationResult<ClientGateTokenResponse> {
  return runZodValidator(gateTokenResponseSchema, payload, 'Gate token response');
}

export function validateClockResponse(payload: unknown): ValidationResult<ClientClockResponse> {
  return runZodValidator(clockResponseSchema, payload, 'Clock response');
}

export function validateReportMutationResponse(
  payload: unknown
): ValidationResult<ClientReportMutationResponse> {
  return runZodValidator(reportMutationResponseSchema, payload, 'Report mutation response');
}

export function validateReportReviewResponse(
  payload: unknown
): ValidationResult<ClientReportReviewResponse> {
  return runZodValidator(reportReviewResponseSchema, payload, 'Report review response');
}

export function validateDisputeMutationResponse(
  payload: unknown
): ValidationResult<ClientDisputeMutationResponse> {
  return runZodValidator(disputeMutationResponseSchema, payload, 'Dispute mutation response');
}

export function validateAssignmentsMutationResponse(
  payload: unknown
): ValidationResult<ClientAssignmentsMutationResponse> {
  return runZodValidator(assignmentsMutationResponseSchema, payload, 'Assignments response');
}

export function validateActiveSessionsResponse(
  payload: unknown
): ValidationResult<ClientActiveSessionsListResponse> {
  return runZodValidator(activeSessionsListResponseSchema, payload, 'Active sessions response');
}

export function validateRevokeSessionResponse(
  payload: unknown
): ValidationResult<ClientRevokeSessionResponse> {
  return runZodValidator(revokeSessionResponseSchema, payload, 'Revoke session response');
}

export function validateRevokeOtherSessionsResponse(
  payload: unknown
): ValidationResult<ClientRevokeOtherSessionsResponse> {
  return runZodValidator(revokeOtherSessionsResponseSchema, payload, 'Revoke other sessions response');
}

export function validateAdminUsersResponse(
  payload: unknown
): ValidationResult<ClientAdminUsersListResponse> {
  return runZodValidator(adminUsersListResponseSchema, payload, 'Admin users response');
}

export function validateAdminUserMutationResponse(
  payload: unknown
): ValidationResult<ClientAdminUserMutationResponse> {
  return runZodValidator(
    adminUserMutationResponseSchema,
    payload,
    'Admin user mutation response'
  );
}

async function postAdminUserMutation(
  url: string,
  body: Record<string, unknown>,
  options?: { signal?: AbortSignal; stepUpToken?: string }
): Promise<ClientAdminUserMutationResult> {
  try {
    const trimmedStepUp = options?.stepUpToken?.trim();
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        ...buildCookieRequestHeaders({
          method: 'POST',
          includeCsrf: true,
          hasJsonBody: true,
        }),
        ...(trimmedStepUp ? { 'X-MFA-Step-Up': trimmedStepUp } : {}),
      },
      credentials: 'include',
      body: JSON.stringify(body),
      signal: options?.signal,
    });

    if (!res.ok) {
      let errorCode = `HTTP_${res.status}`;
      let message: string | undefined;
      try {
        const errJson = (await res.json()) as { error?: unknown; message?: unknown };
        if (typeof errJson.error === 'string' && errJson.error.trim()) {
          errorCode = errJson.error.trim();
        }
        if (typeof errJson.message === 'string' && errJson.message.trim()) {
          message = errJson.message.trim();
        }
      } catch (err: unknown) {
        message = `HTTP ${res.status} error response could not be parsed as JSON.`;
        console.warn(
          `[productApiClient] Failed to parse admin mutation error response (HTTP ${res.status}):`,
          err instanceof Error ? err.message : String(err)
        );
      }
      return { ok: false, status: res.status, error: errorCode, message };
    }

    const payload: unknown = await res.json();
    const validation = validateAdminUserMutationResponse(payload);
    if (!validation.ok) {
      return {
        ok: false,
        status: res.status,
        error: 'INVALID_RESPONSE_SCHEMA',
        message: validation.reason,
      };
    }
    return { ok: true, data: validation.value };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, status: 0, error: 'ABORTED' };
    }
    return { ok: false, status: 0, error: 'NETWORK_ERROR', message: 'Network request failed.' };
  }
}

export function updateAdminUserStatus(
  userId: string,
  payload: { active: boolean; reason: string },
  options?: { signal?: AbortSignal; stepUpToken?: string }
): Promise<ClientAdminUserMutationResult> {
  return postAdminUserMutation(
    `/api/v1/admin/users/${encodeURIComponent(userId)}/status`,
    { active: payload.active, reason: payload.reason },
    options
  );
}

export function updateAdminUserRole(
  userId: string,
  payload: { role: ClientUserRole; reason: string },
  options?: { signal?: AbortSignal; stepUpToken?: string }
): Promise<ClientAdminUserMutationResult> {
  return postAdminUserMutation(
    `/api/v1/admin/users/${encodeURIComponent(userId)}/role`,
    { role: payload.role, reason: payload.reason },
    options
  );
}

// ---------------------------------------------------------------------------
// Wave V4-08A.3b — Admin TOTP MFA & Step-Up Grant Schemas
// ---------------------------------------------------------------------------

export const mfaSessionStateSchema = z.enum(['PENDING', 'RECOVERY', 'VERIFIED']);
export type ClientMfaSessionState = z.infer<typeof mfaSessionStateSchema>;

export const mfaStatusResponseSchema = z.object({
  enrolled: z.boolean(),
  enabledAt: z.nullable(z.string()),
  locked: z.boolean(),
  lockedUntil: z.nullable(z.string()),
  failedAttempts: safeNonNegIntSchema,
  epoch: safeNonNegIntSchema,
  remainingRecoveryCodes: safeNonNegIntSchema,
  sessionState: z.nullable(mfaSessionStateSchema),
  sessionVerifiedAt: z.nullable(z.string()),
  pendingEnrollment: z.boolean(),
  stepUpEnforced: z.boolean(),
  authMethod: z.enum(['bearer', 'cookie']),
  persistenceMode: z.optional(persistenceModeSchema),
});
export type ClientMfaStatusResponse = z.infer<typeof mfaStatusResponseSchema>;

export const mfaEnrollStartResponseSchema = z.object({
  enrollmentToken: nonEmptyStringSchema,
  provisioningUri: nonEmptyStringSchema,
  secretBase32: nonEmptyStringSchema,
  epoch: safePosIntSchema,
  expiresAt: nonEmptyStringSchema,
  persistenceMode: z.optional(persistenceModeSchema),
});
export type ClientMfaEnrollStartResponse = z.infer<typeof mfaEnrollStartResponseSchema>;

export const mfaEnrollConfirmResponseSchema = z.object({
  enrolled: z.literal(true),
  enabledAt: nonEmptyStringSchema,
  epoch: safePosIntSchema,
  recoveryCodes: z.array(nonEmptyStringSchema),
  sessionState: z.literal('VERIFIED'),
  persistenceMode: z.optional(persistenceModeSchema),
});
export type ClientMfaEnrollConfirmResponse = z.infer<typeof mfaEnrollConfirmResponseSchema>;

export const mfaVerifyResponseSchema = z.object({
  verified: z.literal(true),
  verifiedAt: nonEmptyStringSchema,
  epoch: safePosIntSchema,
  sessionState: z.literal('VERIFIED'),
  persistenceMode: z.optional(persistenceModeSchema),
});
export type ClientMfaVerifyResponse = z.infer<typeof mfaVerifyResponseSchema>;

export const mfaRecoverResponseSchema = z.object({
  recovered: z.literal(true),
  verifiedAt: nonEmptyStringSchema,
  remainingCodes: safeNonNegIntSchema,
  epoch: safePosIntSchema,
  sessionState: z.literal('RECOVERY'),
  persistenceMode: z.optional(persistenceModeSchema),
});
export type ClientMfaRecoverResponse = z.infer<typeof mfaRecoverResponseSchema>;

export const mfaStepUpResponseSchema = z.object({
  stepUpToken: nonEmptyStringSchema,
  action: nonEmptyStringSchema,
  method: nonEmptyStringSchema,
  path: nonEmptyStringSchema,
  targetId: z.nullable(z.string()),
  expiresAt: nonEmptyStringSchema,
  persistenceMode: z.optional(persistenceModeSchema),
});
export type ClientMfaStepUpResponse = z.infer<typeof mfaStepUpResponseSchema>;

export function validateMfaStatusResponse(
  payload: unknown
): ValidationResult<ClientMfaStatusResponse> {
  return runZodValidator(mfaStatusResponseSchema, payload, 'MFA status response');
}

export function validateMfaEnrollStartResponse(
  payload: unknown
): ValidationResult<ClientMfaEnrollStartResponse> {
  return runZodValidator(mfaEnrollStartResponseSchema, payload, 'MFA enroll start response');
}

export function validateMfaEnrollConfirmResponse(
  payload: unknown
): ValidationResult<ClientMfaEnrollConfirmResponse> {
  return runZodValidator(mfaEnrollConfirmResponseSchema, payload, 'MFA enroll confirm response');
}

export function validateMfaVerifyResponse(
  payload: unknown
): ValidationResult<ClientMfaVerifyResponse> {
  return runZodValidator(mfaVerifyResponseSchema, payload, 'MFA verify response');
}

export function validateMfaRecoverResponse(
  payload: unknown
): ValidationResult<ClientMfaRecoverResponse> {
  return runZodValidator(mfaRecoverResponseSchema, payload, 'MFA recover response');
}

export function validateMfaStepUpResponse(
  payload: unknown
): ValidationResult<ClientMfaStepUpResponse> {
  return runZodValidator(mfaStepUpResponseSchema, payload, 'MFA step-up response');
}

// ---------------------------------------------------------------------------
// Wave V4-08E.1 — Authoritative Scheduling Calendar & Schedule-Change Schemas
// ---------------------------------------------------------------------------

export const scheduleChangeStatusSchema = z.enum(['SUBMITTED', 'APPROVED', 'REJECTED']);
export type ClientScheduleChangeStatus = z.infer<typeof scheduleChangeStatusSchema>;

export const schedulePendingChangeSchema = z.object({
  id: nonEmptyStringSchema,
  proposedStartAt: z.nullable(z.string()),
  proposedEndAt: z.nullable(z.string()),
  expectedBookingVersion: z.nullable(safePosIntSchema),
  reason: z.string(),
  status: z.literal('SUBMITTED'),
  requestedByUserId: nonEmptyStringSchema,
  rowVersion: safePosIntSchema,
  createdAt: z.string(),
});
export type ClientSchedulePendingChange = z.infer<typeof schedulePendingChangeSchema>;

export const scheduleCalendarItemSchema = z.object({
  bookingId: nonEmptyStringSchema,
  propertyId: nonEmptyStringSchema,
  title: nonEmptyStringSchema,
  roleCode: nonEmptyStringSchema,
  headcount: safePosIntSchema,
  startsAt: nonEmptyStringSchema,
  endsAt: nonEmptyStringSchema,
  status: bookingStatusSchema,
  rowVersion: safePosIntSchema,
  assignedCount: safeNonNegIntSchema,
  myAssignmentId: z.nullable(nonEmptyStringSchema),
  myAssignmentStatus: z.nullable(nonEmptyStringSchema),
  pendingScheduleChange: z.nullable(schedulePendingChangeSchema),
});
export type ClientScheduleCalendarItem = z.infer<typeof scheduleCalendarItemSchema>;

export const scheduleCalendarResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStringSchema,
  items: z.array(scheduleCalendarItemSchema),
  nextCursor: z.nullable(nonEmptyStringSchema),
  asOf: nonEmptyStringSchema,
});
export type ClientScheduleCalendarResponse = z.infer<typeof scheduleCalendarResponseSchema>;

export const scheduleChangeRecordSchema = z.object({
  id: nonEmptyStringSchema,
  tenantId: nonEmptyStringSchema,
  bookingId: nonEmptyStringSchema,
  requestedByUserId: nonEmptyStringSchema,
  fieldName: nonEmptyStringSchema,
  proposedValue: nonEmptyStringSchema,
  proposedStartAt: z.nullable(z.string()),
  proposedEndAt: z.nullable(z.string()),
  expectedBookingVersion: z.nullable(safePosIntSchema),
  reason: nonEmptyStringSchema,
  status: scheduleChangeStatusSchema,
  decidedByUserId: z.nullable(z.string()),
  rowVersion: safePosIntSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ClientScheduleChangeRecord = z.infer<typeof scheduleChangeRecordSchema>;

export const scheduleChangeCreateResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStringSchema,
  item: scheduleChangeRecordSchema,
});
export type ClientScheduleChangeCreateResponse = z.infer<typeof scheduleChangeCreateResponseSchema>;

export const scheduleChangeDecisionBookingSchema = z.object({
  id: nonEmptyStringSchema,
  startsAt: nonEmptyStringSchema,
  endsAt: nonEmptyStringSchema,
  rowVersion: safePosIntSchema,
});
export type ClientScheduleChangeDecisionBooking = z.infer<
  typeof scheduleChangeDecisionBookingSchema
>;

export const scheduleChangeDecisionResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStringSchema,
  item: scheduleChangeRecordSchema,
  booking: z.nullable(scheduleChangeDecisionBookingSchema),
});
export type ClientScheduleChangeDecisionResponse = z.infer<
  typeof scheduleChangeDecisionResponseSchema
>;

export function validateScheduleCalendarResponse(
  payload: unknown
): ValidationResult<ClientScheduleCalendarResponse> {
  return runZodValidator(scheduleCalendarResponseSchema, payload, 'Schedule calendar response');
}

export function validateScheduleChangeCreateResponse(
  payload: unknown
): ValidationResult<ClientScheduleChangeCreateResponse> {
  return runZodValidator(
    scheduleChangeCreateResponseSchema,
    payload,
    'Schedule change create response'
  );
}

export function validateScheduleChangeDecisionResponse(
  payload: unknown
): ValidationResult<ClientScheduleChangeDecisionResponse> {
  return runZodValidator(
    scheduleChangeDecisionResponseSchema,
    payload,
    'Schedule change decision response'
  );
}

export function buildScheduleCalendarQuery(params: {
  from: string;
  to: string;
  propertyId?: string | null;
  cursor?: string | null;
  limit?: number;
}): string {
  const sp = new URLSearchParams();
  sp.set('from', params.from);
  sp.set('to', params.to);
  if (params.propertyId && params.propertyId.trim()) {
    sp.set('propertyId', params.propertyId.trim());
  }
  if (params.cursor && params.cursor.trim()) {
    sp.set('cursor', params.cursor.trim());
  }
  if (typeof params.limit === 'number' && Number.isInteger(params.limit) && params.limit > 0) {
    sp.set('limit', String(Math.min(100, params.limit)));
  }
  return sp.toString();
}

// ---------------------------------------------------------------------------
// Wave V4-08E.2 (2/2) — Live Attendance Summary & Venue Coverage API Clients
// ---------------------------------------------------------------------------

export const supplyDensityBandSchema = z.enum(['<5', '5-9', '10-14', '15+']);
export type ClientSupplyDensityBand = z.infer<typeof supplyDensityBandSchema>;

export const venueCoverageBandSchema = z.enum([
  'UNKNOWN',
  'SUPPRESSED',
  'FULL',
  'HIGH',
  'PARTIAL',
  'LOW',
]);
export type ClientVenueCoverageBand = z.infer<typeof venueCoverageBandSchema>;

export const attendanceSummaryRoleRowSchema = z.object({
  roleCode: nonEmptyStringSchema,
  committed: safeNonNegIntSchema,
  offered: safeNonNegIntSchema,
  accepted: safeNonNegIntSchema,
  arrived: safeNonNegIntSchema,
  present: safeNonNegIntSchema,
  completed: safeNonNegIntSchema,
  shortfall: safeNonNegIntSchema,
  replacementEta: z.nullable(z.string()),
  updatedAt: nonEmptyStringSchema,
});
export type ClientAttendanceSummaryRoleRow = z.infer<typeof attendanceSummaryRoleRowSchema>;

export const attendanceSummaryFinanceCloseSchema = z.object({
  status: z.enum(['SUBMITTED', 'FINANCE_APPROVED', 'DISPUTED']),
  approvedHeadcount: safeNonNegIntSchema,
  evidenceVerified: z.boolean(),
});
export type ClientAttendanceSummaryFinanceClose = z.infer<
  typeof attendanceSummaryFinanceCloseSchema
>;

export const bookingAttendanceSummaryResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStringSchema,
  asOf: nonEmptyStringSchema,
  bookingId: nonEmptyStringSchema,
  bookingVersion: safePosIntSchema,
  rows: z.array(attendanceSummaryRoleRowSchema),
  financeClose: z.nullable(attendanceSummaryFinanceCloseSchema),
});
export type ClientBookingAttendanceSummaryResponse = z.infer<
  typeof bookingAttendanceSummaryResponseSchema
>;

export const venueCoverageWorkerBucketSchema = z.object({
  band: supplyDensityBandSchema,
  suppressed: z.boolean(),
});
export type ClientVenueCoverageWorkerBucket = z.infer<typeof venueCoverageWorkerBucketSchema>;

export const venueCoverageItemSchema = z.object({
  bookingId: nonEmptyStringSchema,
  propertyId: nonEmptyStringSchema,
  title: nonEmptyStringSchema,
  roleCode: nonEmptyStringSchema,
  startsAt: nonEmptyStringSchema,
  endsAt: nonEmptyStringSchema,
  bookingStatus: bookingStatusSchema,
  venueConfigId: z.nullable(nonEmptyStringSchema),
  venueLabel: z.nullable(z.string()),
  zoneCode: z.nullable(z.string()),
  radiusMeters: z.nullable(safePosIntSchema),
  venueMapped: z.boolean(),
  committedHeadcount: z.optional(z.nullable(safeNonNegIntSchema)),
  committedHeadcountBand: z.optional(venueCoverageWorkerBucketSchema),
  workerCounts: z.object({
    assigned: venueCoverageWorkerBucketSchema,
    arrived: venueCoverageWorkerBucketSchema,
    present: venueCoverageWorkerBucketSchema,
    completed: venueCoverageWorkerBucketSchema,
    shortfall: venueCoverageWorkerBucketSchema,
  }),
  coverageBand: venueCoverageBandSchema,
  suppressed: z.boolean(),
});
export type ClientVenueCoverageItem = z.infer<typeof venueCoverageItemSchema>;

export const venueCoverageResponseSchema = z.object({
  ok: z.literal(true),
  source: nonEmptyStringSchema,
  items: z.array(venueCoverageItemSchema),
  nextCursor: z.nullable(nonEmptyStringSchema),
  asOf: nonEmptyStringSchema,
});
export type ClientVenueCoverageResponse = z.infer<typeof venueCoverageResponseSchema>;

export function validateBookingAttendanceSummaryResponse(
  payload: unknown
): ValidationResult<ClientBookingAttendanceSummaryResponse> {
  return runZodValidator(
    bookingAttendanceSummaryResponseSchema,
    payload,
    'Booking attendance summary response'
  );
}

export function validateVenueCoverageResponse(
  payload: unknown
): ValidationResult<ClientVenueCoverageResponse> {
  return runZodValidator(venueCoverageResponseSchema, payload, 'Venue coverage response');
}

export function buildVenueCoverageQuery(params: {
  from: string;
  to: string;
  propertyId?: string | null;
  cursor?: string | null;
  limit?: number;
}): string {
  const sp = new URLSearchParams();
  sp.set('from', params.from);
  sp.set('to', params.to);
  if (params.propertyId && params.propertyId.trim()) {
    sp.set('propertyId', params.propertyId.trim());
  }
  if (params.cursor && params.cursor.trim()) {
    sp.set('cursor', params.cursor.trim());
  }
  if (typeof params.limit === 'number' && Number.isInteger(params.limit) && params.limit > 0) {
    sp.set('limit', String(Math.min(100, params.limit)));
  }
  return sp.toString();
}

export type LiveAttendanceFetchResult<T> =
  | { ok: true; data: T }
  | { ok: false; aborted: boolean; status: number; code: string; message: string };

function readLiveErrorFields(
  payload: unknown,
  fallbackStatus: number
): { code: string; message: string } {
  const obj = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const code =
    typeof obj.code === 'string' && obj.code.trim()
      ? obj.code.trim()
      : typeof obj.error === 'string' && obj.error.trim()
        ? obj.error.trim()
        : `HTTP_${fallbackStatus}`;
  const rawMessage =
    typeof obj.message === 'string' && obj.message.trim()
      ? obj.message.trim()
      : typeof obj.error === 'string' && obj.error.trim() && obj.error.trim() !== code
        ? obj.error.trim()
        : typeof obj.reason === 'string' && obj.reason.trim()
          ? obj.reason.trim()
          : '';
  return {
    code,
    message: rawMessage || `Request failed (${code})`,
  };
}

function isAbortLikeError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

export async function fetchBookingAttendanceSummary(
  bookingId: string,
  options?: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    scope?: 'own' | 'booking';
  }
): Promise<LiveAttendanceFetchResult<ClientBookingAttendanceSummaryResponse>> {
  const cleanId = bookingId.trim();
  if (!cleanId) {
    return {
      ok: false,
      aborted: false,
      status: 400,
      code: 'INVALID_ID',
      message: 'Booking ID is required',
    };
  }
  const fetchFn = options?.fetchImpl ?? fetch;
  const scopeQuery = options?.scope ? `?scope=${encodeURIComponent(options.scope)}` : '';
  try {
    const res = await fetchFn(
      `/api/v1/bookings/${encodeURIComponent(cleanId)}/attendance-summary${scopeQuery}`,
      {
        method: 'GET',
        credentials: 'include',
        headers: buildCookieRequestHeaders({ method: 'GET' }),
        signal: options?.signal,
      }
    );
    if (options?.signal?.aborted) {
      return { ok: false, aborted: true, status: 0, code: 'ABORTED', message: 'Request aborted' };
    }
    const payload: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const err = readLiveErrorFields(payload, res.status);
      return { ok: false, aborted: false, status: res.status, code: err.code, message: err.message };
    }
    const validated = validateBookingAttendanceSummaryResponse(payload);
    if (!validated.ok) {
      return {
        ok: false,
        aborted: false,
        status: res.status,
        code: 'SCHEMA_INVALID',
        message: validated.reason,
      };
    }
    return { ok: true, data: validated.value };
  } catch (err) {
    if (isAbortLikeError(err, options?.signal)) {
      return { ok: false, aborted: true, status: 0, code: 'ABORTED', message: 'Request aborted' };
    }
    return {
      ok: false,
      aborted: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message: err instanceof Error ? err.message : 'Unable to reach attendance summary service',
    };
  }
}

export async function fetchVenuesCoverage(
  params: {
    from: string;
    to: string;
    propertyId?: string | null;
    cursor?: string | null;
    limit?: number;
  },
  options?: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  }
): Promise<LiveAttendanceFetchResult<ClientVenueCoverageResponse>> {
  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const query = buildVenueCoverageQuery(params);
    const res = await fetchFn(`/api/v1/venues/coverage?${query}`, {
      method: 'GET',
      credentials: 'include',
      headers: buildCookieRequestHeaders({ method: 'GET' }),
      signal: options?.signal,
    });
    if (options?.signal?.aborted) {
      return { ok: false, aborted: true, status: 0, code: 'ABORTED', message: 'Request aborted' };
    }
    const payload: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const err = readLiveErrorFields(payload, res.status);
      return { ok: false, aborted: false, status: res.status, code: err.code, message: err.message };
    }
    const validated = validateVenueCoverageResponse(payload);
    if (!validated.ok) {
      return {
        ok: false,
        aborted: false,
        status: res.status,
        code: 'SCHEMA_INVALID',
        message: validated.reason,
      };
    }
    return { ok: true, data: validated.value };
  } catch (err) {
    if (isAbortLikeError(err, options?.signal)) {
      return { ok: false, aborted: true, status: 0, code: 'ABORTED', message: 'Request aborted' };
    }
    return {
      ok: false,
      aborted: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message: err instanceof Error ? err.message : 'Unable to reach venue coverage service',
    };
  }
}

