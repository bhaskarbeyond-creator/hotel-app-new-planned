/**
 * AtithiOps V14.29 — Hardened Product V1 API Router (15 `/api/v1` Routes)
 *
 * Security & Integrity Guarantees:
 *   - P0-01: Per-user salted `crypto.scrypt` + `crypto.timingSafeEqual` (zero shared passcode, zero hardcoded prod creds)
 *   - P0-02: Audience-isolated HMAC-SHA256 product tokens signed with `PRODUCT_SESSION_SECRET`,
 *            `aud: 'product-v1'`, `typ: 'product-session'`, durable `sessions` revocation check (`jti`)
 *   - P0-03: Fail closed in `NODE_ENV=production` unless `PRODUCT_SESSION_SECRET` (>=32 chars, distinct
 *            from `SESSION_SECRET`) AND a durable PostgreSQL repository are configured
 *   - P1-01: Object-level participation & agency ownership authz (WORKER assigned-only; AGENCY own-workers & own-booking roster only)
 *   - P1-02: Read-inside-tx / lock semantics + CAS `row_version` (`409 STALE_VERSION`)
 *   - P1-03: Non-destructive roster replacement (`replaces_id`, preserves seats, blocks removing attended seats)
 *   - P1-04: Explicit booking & assignment state-transition matrices; blocks `CLOSED` when unresolved `CHECK_IN` exists (`409 UNRESOLVED_ATTENDANCE`)
 *   - P1-05: Purpose-bound single-use QR grants (`CHECK_IN` | `CHECK_OUT`); rejects `CHECK_OUT` without prior `CHECK_IN` (`409 INVALID_CLOCK_SEQUENCE`)
 *   - P1-06: Server-computed `verifiedHeadcount` + dedicated immutable `evidenceFingerprint` column; forbids self-approval (`403`); approved reports immutable (`409`)
 *   - P1-07: Only booking participants may open disputes; forbids self-resolution (`403`)
 *   - P1-08: Scoped idempotency `(tenant_id, actor_id, operation, idempotency_key)` with fingerprint mismatch (`409`)
 *   - P1-12: Async `scrypt` password verification, bounded rate-limiter map (never evicts locked keys), global auth-attempt cap (`429`)
 *   - P2-04: Safe `decodeURIComponent` returning `400 MALFORMED_ID`
 */

import crypto from 'node:crypto';
import { z } from 'zod';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  MAX_QR_TOKEN_LENGTH,
  mintBoundGateQrToken,
  verifyBoundGateQrToken,
} from '../src/domain/geoLocation';
import {
  buildClearSessionCookieHeader,
  buildNewCookieSession,
  deriveCsrfToken,
  evaluateCookieSessionValidity,
  extractSessionCookieFromRequest,
  SESSION_COOKIE_NAME,
  hashCookieSessionToken,
  isStateChangingMethod,
  parseOriginAllowlist,
  validateSameOriginRequest,
  verifyCsrfToken,
  type CookieRevokeReason,
  type CookieSessionLookupResult,
  type CookieSessionRecord,
} from './cookieSession';
import {
  AdminMfaError,
  MFA_RESET_PATH,
  buildStepUpIntentDigest,
  createInMemoryAdminMfaService,
  resolveAdminMfaKeyMaterial,
  type AdminMfaKeyMaterial,
  type AdminMfaService,
} from './adminMfa';
// [V4-WIRE-T13] shared, value-identical limits (no behavior change)
import { DEFAULT_MAX_BODY_BYTES } from './v4RequestSafetyGuard';
import { MS_PER_HOUR } from './v4ShiftOverlapDetector';
import { DEFAULT_RATE_LIMIT_MAX_BUCKETS } from './v4SecurityMiddlewareBundle';

const STRICT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Zod boundary schemas (static audit MISSING_ZOD_SCHEMA). Error codes are unchanged.
const adminUsersRoleSchema = z.enum(['ALL', 'ADMIN', 'BUYER', 'AGENCY', 'WORKER']);
const adminUsersActiveSchema = z.enum(['all', 'true', 'false']);
const bookingsListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).optional(),
});
const bookingCreatePayloadSchema = z
  .object({
    title: z.string().min(3).max(120),
    roleCode: z.string().min(1).max(40),
    headcount: z.number().int().min(1).max(500),
    startsAt: z.string().min(1),
    endsAt: z.string().min(1),
    propertyId: z.string().regex(STRICT_UUID_REGEX),
  })
  .refine((v) => Date.parse(v.endsAt) > Date.parse(v.startsAt), { message: 'END_BEFORE_START' });
const clockActionSchema = z.enum(['CHECK_IN', 'CHECK_OUT']);
const clockTokenSchema = z.string().min(1).max(MAX_QR_TOKEN_LENGTH);
const MAX_BODY_BYTES = DEFAULT_MAX_BODY_BYTES;
const MIN_SECRET_LEN = 32;
const SESSION_TTL_SEC = 8 * 60 * 60; // max 8h lifetime
const MAX_IAT_FUTURE_SKEW_SEC = 60;
const LOGIN_RATE_LIMIT_MAX = 10;
const LOGIN_RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_RATE_LIMIT_ENTRIES = DEFAULT_RATE_LIMIT_MAX_BUCKETS;
const GLOBAL_LOGIN_RATE_LIMIT_MAX = 200;
const MAX_CONCURRENT_SCRYPT = 8;
const MAX_LOGIN_CANDIDATES = 5;
const MAX_QR_TTL_MS = 15 * 60 * 1000;
const DEFAULT_QR_TTL_MS = 5 * 60 * 1000;

export const PRODUCT_TOKEN_AUDIENCE = 'product-v1' as const;
export const PRODUCT_TOKEN_TYPE = 'product-session' as const;

export type ProductRole = 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN';
export type BookingStatus =
  | 'OPEN'
  | 'ALLOCATED'
  | 'IN_PROGRESS'
  | 'RECONCILING'
  | 'CLOSED'
  | 'CANCELLED';
export type AssignmentStatus = 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'REPLACED';
export type QrPurpose = 'CHECK_IN' | 'CHECK_OUT';
export type ReportStatus = 'SUBMITTED' | 'APPROVED' | 'REVISION_REQUESTED';
export type DisputeStatus = 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED' | 'REJECTED';

const VALID_PRODUCT_ROLES: ReadonlySet<string> = new Set<ProductRole>([
  'BUYER',
  'AGENCY',
  'WORKER',
  'ADMIN',
]);

export class ProductApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message?: string, details?: Record<string, unknown>) {
    super(message ?? code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ProductUserRecord {
  tenantId: string;
  id: string;
  email: string;
  role: ProductRole;
  displayName: string;
  propertyId: string | null;
  passwordHash: string;
  active: boolean;
  createdAt: string;
}

export interface PublicProductUser {
  sub: string;
  tenantId: string;
  role: ProductRole;
  displayName: string;
  propertyId: string | null;
}

export interface ProductWorkerRecord {
  tenantId: string;
  id: string;
  userId: string | null;
  agencyId: string | null;
  displayName: string;
  phoneHash: string;
  verified: boolean;
  active: boolean;
}

export interface ProductSessionClaims {
  sub: string;
  tenantId: string;
  role: ProductRole;
  aud: typeof PRODUCT_TOKEN_AUDIENCE;
  typ: typeof PRODUCT_TOKEN_TYPE;
  jti: string;
  iat: number;
  exp: number;
}

export interface ProductSessionRecord {
  tenantId: string;
  jti: string;
  userId: string;
  tokenHash: string;
  audience: typeof PRODUCT_TOKEN_AUDIENCE;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface ProductBooking {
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
  status: BookingStatus;
  rowVersion: number;
  createdAt: string;
}

export interface ProductAssignment {
  id: string;
  tenantId: string;
  bookingId: string;
  seatNo: number;
  workerId: string;
  workerUserId: string | null;
  workerAgencyId?: string | null;
  workerName: string;
  status: AssignmentStatus;
  replacesId: string | null;
  rowVersion: number;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  createdAt: string;
}

export interface ProductQrGrant {
  tenantId: string;
  jti: string;
  assignmentId: string;
  purpose: QrPurpose;
  expiresAt: string;
  consumedAt: string | null;
  createdBy: string;
}

export interface ProductAttendanceEvent {
  tenantId: string;
  id: string;
  assignmentId: string;
  bookingId: string;
  eventType: QrPurpose;
  qrJti: string;
  actorId: string;
  recordedAt: string;
}

export interface ProductReportRevision {
  id: string;
  tenantId: string;
  bookingId: string;
  revisionNo: number;
  submittedBy: string;
  verifiedHeadcount: number;
  approvedBy: string | null;
  status: ReportStatus;
  notes: string;
  evidenceFingerprint: string | null;
  createdAt: string;
}

export interface ProductDispute {
  id: string;
  tenantId: string;
  bookingId: string;
  openedBy: string;
  resolvedBy: string | null;
  status: DisputeStatus;
  evidenceNote: string;
  resolutionNote: string | null;
  rowVersion: number;
  createdAt: string;
}

export interface IdempotencyRecord {
  requestFingerprint: string;
  responseStatus: number;
  responseBody: Record<string, unknown>;
}

export interface ActiveCookieSessionItem {
  sessionRef: string;
  userId: string;
  displayName: string;
  role: ProductRole;
  createdAt: string;
  lastSeenAt: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
  isCurrent: boolean;
}

export type RevokeCookieSessionByRefResult =
  | { status: 'REVOKED'; targetDigest: string; targetUserId: string }
  | { status: 'NOT_FOUND' }
  | { status: 'FORBIDDEN' };

export interface AdminUserListItem {
  id: string;
  maskedEmail: string;
  displayName: string;
  role: ProductRole;
  propertyId: string | null;
  active: boolean;
  createdAt: string;
}

export interface AdminUserRoleCounts {
  ALL: number;
  ADMIN: number;
  BUYER: number;
  AGENCY: number;
  WORKER: number;
}

export interface ListTenantUsersInput {
  tenantId: string;
  role?: ProductRole | 'ALL';
  active?: 'all' | 'true' | 'false';
  q?: string;
  limit: number;
  cursor?: string | null;
}

export interface ListTenantUsersResult {
  items: AdminUserListItem[];
  nextCursor: string | null;
  total: number;
  countsByRole: AdminUserRoleCounts;
}

export type AdminUserAuditAction = 'USER_SUSPENDED' | 'USER_REACTIVATED' | 'USER_ROLE_CHANGED';

export interface AdminUserAuditSummary {
  id: string;
  tenantId: string;
  actorId: string;
  action: AdminUserAuditAction;
  targetType: 'USER';
  targetId: string;
  reason: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface UpdateAdminUserStatusInput {
  tenantId: string;
  actorUserId: string;
  targetUserId: string;
  active: boolean;
  reason: string;
  nowIso: string;
}

export interface UpdateAdminUserStatusResult {
  user: AdminUserListItem;
  revokedCookieSessions: number;
  revokedBearerSessions: number;
  auditEvent: AdminUserAuditSummary;
}

export interface UpdateAdminUserRoleInput {
  tenantId: string;
  actorUserId: string;
  targetUserId: string;
  role: ProductRole;
  reason: string;
  nowIso: string;
}

export interface UpdateAdminUserRoleResult {
  user: AdminUserListItem;
  revokedCookieSessions: number;
  revokedBearerSessions: number;
  auditEvent: AdminUserAuditSummary;
}

export interface ProductRepository {
  readonly persistenceMode: 'memory' | 'postgres';
  findUsersByEmail(email: string, options?: { tenantId?: string }): Promise<ProductUserRecord[]>;
  getUserById(tenantId: string, userId: string): Promise<ProductUserRecord | null>;
  createSession(record: ProductSessionRecord): Promise<void>;
  isSessionActive(
    tenantId: string,
    jti: string,
    tokenHash: string,
    expectedRole: ProductRole,
    nowSec: number
  ): Promise<boolean>;
  revokeSession(tenantId: string, jti: string, tokenHash: string): Promise<void>;
  createCookieSession(record: CookieSessionRecord, bearer?: ProductSessionRecord): Promise<void>;
  lookupCookieSession(sessionDigest: string): Promise<CookieSessionLookupResult | null>;
  touchCookieSession(
    tenantId: string,
    sessionDigest: string,
    lastSeenAt: string,
    idleExpiresAt: string
  ): Promise<boolean>;
  rotateCookieSession(input: {
    tenantId: string;
    oldSessionDigest: string;
    newRecord: CookieSessionRecord;
    bearer?: ProductSessionRecord;
    revokedAt: string;
  }): Promise<void>;
  revokeCookieSession(input: {
    tenantId: string;
    sessionDigest: string;
    reason: CookieRevokeReason;
    revokedAt: string;
    rotatedToDigest?: string | null;
  }): Promise<void>;
  listActiveCookieSessions(input: {
    tenantId: string;
    userId?: string;
    nowIso: string;
    currentSessionDigest?: string | null;
  }): Promise<ActiveCookieSessionItem[]>;
  revokeCookieSessionByRef(input: {
    tenantId: string;
    actorUserId: string;
    actorRole: ProductRole;
    sessionRef: string;
    nowIso: string;
  }): Promise<RevokeCookieSessionByRefResult>;
  revokeOtherCookieSessions(input: {
    tenantId: string;
    userId: string;
    keepSessionDigest: string | null;
    nowIso: string;
  }): Promise<number>;
  listTenantUsers(input: ListTenantUsersInput): Promise<ListTenantUsersResult>;
  updateAdminUserStatus(input: UpdateAdminUserStatusInput): Promise<UpdateAdminUserStatusResult>;
  updateAdminUserRole(input: UpdateAdminUserRoleInput): Promise<UpdateAdminUserRoleResult>;
  listAuditEventsForTarget?(tenantId: string, targetId: string): Promise<AdminUserAuditSummary[]>;
  getIdempotencyRecord(
    tenantId: string,
    actorId: string,
    operation: string,
    idempotencyKey: string
  ): Promise<IdempotencyRecord | null>;
  saveIdempotencyRecord(
    tenantId: string,
    actorId: string,
    operation: string,
    idempotencyKey: string,
    record: IdempotencyRecord
  ): Promise<void>;
  listBookings(
    tenantId: string,
    viewer: ProductSessionClaims,
    options: { cursor?: string; limit: number }
  ): Promise<{ items: ProductBooking[]; nextCursor: string | null; total: number }>;
  getBooking(tenantId: string, bookingId: string): Promise<ProductBooking | null>;
  isWorkerAssignedToBooking(tenantId: string, bookingId: string, userId: string): Promise<boolean>;
  createBooking(input: {
    tenantId: string;
    actorId: string;
    actorRole?: ProductRole;
    idempotencyKey: string;
    requestFingerprint: string;
    booking: ProductBooking;
  }): Promise<{ status: number; body: Record<string, unknown>; idempotentReplay: boolean }>;
  transitionBookingStatus(input: {
    tenantId: string;
    bookingId: string;
    actorId: string;
    actorRole?: ProductRole;
    nextStatus: BookingStatus;
    expectedVersion: number;
  }): Promise<ProductBooking>;
  listAssignmentsByBooking(tenantId: string, bookingId: string): Promise<ProductAssignment[]>;
  getAssignment(tenantId: string, assignmentId: string): Promise<ProductAssignment | null>;
  listWorkers(tenantId: string): Promise<ProductWorkerRecord[]>;
  replaceBookingAssignmentsAtomic(input: {
    tenantId: string;
    bookingId: string;
    actorId: string;
    actorRole: ProductRole;
    expectedVersion: number;
    seats: Array<{ seatNo: number; workerId: string }>;
  }): Promise<{ booking: ProductBooking; assignments: ProductAssignment[] }>;
  updateAssignmentStatus(input: {
    tenantId: string;
    assignmentId: string;
    actor: ProductSessionClaims;
    nextStatus: 'ACCEPTED' | 'DECLINED' | 'REPLACED';
    expectedVersion: number;
  }): Promise<ProductAssignment>;
  createQrGrant(grant: ProductQrGrant, actorId: string): Promise<void>;
  consumeQrGrantAndClock(input: {
    tenantId: string;
    assignmentId: string;
    jti: string;
    purpose: QrPurpose;
    actor: ProductSessionClaims;
    nowIso: string;
  }): Promise<{
    event: ProductAttendanceEvent;
    assignment: ProductAssignment;
    booking: ProductBooking;
  }>;
  listReportsByBooking(tenantId: string, bookingId: string): Promise<ProductReportRevision[]>;
  submitReportRevision(input: {
    tenantId: string;
    bookingId: string;
    actorId: string;
    notes: string;
  }): Promise<{ report: ProductReportRevision; booking: ProductBooking }>;
  reviewReportRevision(input: {
    tenantId: string;
    reportId: string;
    actorId: string;
    nextStatus: 'APPROVED' | 'REVISION_REQUESTED';
    notes?: string;
  }): Promise<{ report: ProductReportRevision; booking: ProductBooking }>;
  listDisputesByBooking(tenantId: string, bookingId: string): Promise<ProductDispute[]>;
  openDispute(input: {
    tenantId: string;
    bookingId: string;
    actor: ProductSessionClaims;
    evidenceNote: string;
  }): Promise<ProductDispute>;
  updateDispute(input: {
    tenantId: string;
    disputeId: string;
    actorId: string;
    nextStatus: DisputeStatus;
    resolutionNote?: string;
    expectedVersion: number;
  }): Promise<ProductDispute>;
}

// ---------------------------------------------------------------------------
// V14.29.4 Shared Integrity Helpers (P1-04, P1-05, P1-06)
// ---------------------------------------------------------------------------

const HOUR_MS = MS_PER_HOUR;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const SESSION_REF_REGEX = /^sess_[0-9a-f]{16}$/;

export function deriveSessionRefHandle(sessionDigest: string): string {
  const normalized = sessionDigest.trim().toLowerCase();
  if (!SHA256_HEX_REGEX.test(normalized)) {
    throw new ProductApiError(400, 'INVALID_SESSION_DIGEST');
  }
  const refHash = crypto
    .createHash('sha256')
    .update(`${normalized}:ref`, 'utf8')
    .digest('hex');
  return `sess_${refHash.slice(0, 16)}`;
}

export function maskEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0 || atIdx === trimmed.length - 1) {
    return '***@***';
  }
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const firstChar = local[0] ?? '*';
  return `${firstChar}***@${domain}`;
}

export const AUDIT_REASON_SENSITIVE_PATTERNS: ReadonlyArray<RegExp> = [
  /(?<!\d)\d{4}(?:[\s./\-]?\d{4}){2,3}(?!\d)/,
  /(?:\+91[\s./\-]?)?[6-9]\d{9}\b/,
  /(?:\+91[\s./\-]?)?[6-9]\d{4}[\s./\-]?\d{5}\b/,
  /(?:\+91[\s./\-]?)?[6-9]\d{2}[\s./\-]?\d{3}[\s./\-]?\d{4}\b/,
  /(?:\+91[\s./\-]?)?[6-9]\d{3}[\s./\-]?\d{3}[\s./\-]?\d{3}\b/,
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  /\b[A-Z]{5}[\s./\-]?\d{4}[\s./\-]?[A-Z]\b/i,
  /\bbearer\s+/i,
  /\beyJ[A-Za-z0-9_-]{10,}/,
  /\b(?:otp|password|passwd|secret|api[_-]?key|token)\s*[:=]/i,
  /\b(?:otp|pin|code)\b[^0-9]{0,20}\b\d{6}\b/i,
  /\b\d{6}\b[^a-z]{0,20}\b(?:otp|pin|code)\b/i,
];

const CONFUSABLE_HOMOGLYPH_MAP: Readonly<Record<string, string>> = {
  // Cyrillic
  '\u0430': 'a', // а
  '\u0435': 'e', // е
  '\u043E': 'o', // о
  '\u0440': 'p', // р
  '\u0441': 'c', // с
  '\u0445': 'x', // х
  '\u0443': 'y', // у
  '\u0455': 's', // ѕ
  '\u0456': 'i', // і
  '\u0410': 'A', // А
  '\u0415': 'E', // Е
  '\u041E': 'O', // О
  '\u0420': 'P', // Р
  '\u0421': 'C', // С
  '\u0425': 'X', // Х
  '\u0423': 'Y', // У
  '\u0405': 'S', // Ѕ
  '\u0406': 'I', // І
  // Greek
  '\u03B1': 'a', // α
  '\u03B2': 'b', // β
  '\u03B5': 'e', // ε
  '\u03B9': 'i', // ι
  '\u03BA': 'k', // κ
  '\u03BF': 'o', // ο
  '\u03C1': 'p', // ρ
  '\u03C4': 't', // τ
  '\u03C5': 'u', // υ
  '\u03C7': 'x', // χ
  '\u03F2': 'c', // ϲ (lunate sigma)
  '\u0391': 'A', // Α
  '\u0392': 'B', // Β
  '\u0395': 'E', // Ε
  '\u0399': 'I', // Ι
  '\u039A': 'K', // Κ
  '\u039F': 'O', // Ο
  '\u03A1': 'P', // Ρ
  '\u03A4': 'T', // Τ
  '\u03A7': 'X', // Χ
};

const CONFUSABLE_HOMOGLYPH_REGEX = new RegExp(
  `[${Object.keys(CONFUSABLE_HOMOGLYPH_MAP).join('')}]`,
  'g'
);

const UNICODE_DECIMAL_DIGIT_CHECK = /^\p{Nd}$/u;
const ISO_DATE_PREFIX_REGEX = /\b\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?\b/g;
const DIGIT_SEPARATOR_RUN_REGEX = /\d[\d\s./\-]{8,}\d/g;
const STRIPPED_SENSITIVE_DIGIT_RUN_REGEX = /^(?:\d{12,19}|(?:91)?[6-9]\d{9})$/;

function foldUnicodeDecimalDigit(ch: string): string {
  const cp = ch.codePointAt(0);
  if (cp === undefined || (cp >= 0x30 && cp <= 0x39)) return ch;
  // Every Unicode \p{Nd} decimal digit script occupies a contiguous 10-code-point block (0..9).
  let zero = cp;
  while (zero > 0 && UNICODE_DECIMAL_DIGIT_CHECK.test(String.fromCodePoint(zero - 1))) {
    zero -= 1;
  }
  return String((cp - zero) % 10);
}

function normalizeAuditReasonForScan(cleaned: string): string {
  return cleaned
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\p{Nd}/gu, foldUnicodeDecimalDigit)
    .replace(CONFUSABLE_HOMOGLYPH_REGEX, (ch) => CONFUSABLE_HOMOGLYPH_MAP[ch] ?? ch);
}

function containsObfuscatedDigitRun(scanTarget: string): boolean {
  const withoutIsoDates = scanTarget.replace(ISO_DATE_PREFIX_REGEX, ' ');
  const runs = withoutIsoDates.match(DIGIT_SEPARATOR_RUN_REGEX);
  if (!runs) return false;
  for (const run of runs) {
    const digitsOnly = run.replace(/[\s./\-]+/g, '');
    if (STRIPPED_SENSITIVE_DIGIT_RUN_REGEX.test(digitsOnly)) {
      return true;
    }
  }
  return false;
}

export function assertSafeAuditReason(rawReason: unknown): string {
  const reason =
    typeof rawReason === 'string'
      ? rawReason.normalize('NFKC').replace(/\p{Cf}/gu, '').trim()
      : '';
  if (reason.length < 5 || reason.length > 500) {
    throw new ProductApiError(
      400,
      'INVALID_REASON',
      'A reason between 5 and 500 characters is required.'
    );
  }
  const scanTarget = normalizeAuditReasonForScan(reason);
  for (const pattern of AUDIT_REASON_SENSITIVE_PATTERNS) {
    if (pattern.test(scanTarget)) {
      throw new ProductApiError(
        400,
        'REASON_SENSITIVE_DATA_REJECTED',
        'Audit reason must not contain sensitive personal IDs, OTPs, tokens, or passwords.'
      );
    }
  }
  if (containsObfuscatedDigitRun(scanTarget)) {
    throw new ProductApiError(
      400,
      'REASON_SENSITIVE_DATA_REJECTED',
      'Audit reason must not contain sensitive personal IDs, OTPs, tokens, or passwords.'
    );
  }
  return reason;
}

export function encodeUserCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify([createdAt, id]), 'utf8').toString('base64url');
}

export function decodeUserCursor(cursor: string): [string, string] | null {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'string' &&
      typeof parsed[1] === 'string' &&
      Number.isFinite(Date.parse(parsed[0])) &&
      parsed[1].length > 0
    ) {
      return [parsed[0], parsed[1]];
    }
    return null;
  } catch {
    return null;
  }
}

export function assertAttendanceTimeWindow(
  purpose: QrPurpose,
  startsAtIso: string,
  endsAtIso: string,
  nowIso: string
): void {
  const nowMs = Date.parse(nowIso);
  const startsMs = Date.parse(startsAtIso);
  const endsMs = Date.parse(endsAtIso);
  const minMs = purpose === 'CHECK_IN' ? startsMs - 2 * HOUR_MS : startsMs;
  const maxMs = purpose === 'CHECK_IN' ? endsMs + 1 * HOUR_MS : endsMs + 4 * HOUR_MS;
  if (
    !Number.isFinite(nowMs) ||
    !Number.isFinite(startsMs) ||
    !Number.isFinite(endsMs) ||
    nowMs < minMs ||
    nowMs > maxMs
  ) {
    throw new ProductApiError(
      409,
      'OUTSIDE_ATTENDANCE_WINDOW',
      purpose === 'CHECK_IN'
        ? 'CHECK_IN is only allowed from 2 hours before startsAt to 1 hour after endsAt.'
        : 'CHECK_OUT is only allowed from startsAt to 4 hours after endsAt.'
    );
  }
}

export function computeEvidenceFingerprint(
  assignments: ReadonlyArray<{ id: string; status: string }>,
  events: ReadonlyArray<{ id: string; eventType: string }>
): string {
  const activeAsg = assignments
    .filter((a) => a.status === 'OFFERED' || a.status === 'ACCEPTED')
    .map((a) => `${a.id.toLowerCase()}:${a.status}`)
    .sort();
  const sortedEvents = events
    .map((e) => `${e.id.toLowerCase()}:${e.eventType}`)
    .sort();
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ assignments: activeAsg, events: sortedEvents }), 'utf8')
    .digest('hex');
}

export function isValidEvidenceFingerprint(value: unknown): value is string {
  return typeof value === 'string' && SHA256_HEX_REGEX.test(value);
}

// ---------------------------------------------------------------------------
// Password hashing (P0-01 / P1-12): per-user salted async scrypt + timingSafeEqual
// ---------------------------------------------------------------------------

export function isBuyerAuthorizedForBooking(
  booking: Pick<ProductBooking, 'buyerUserId' | 'propertyId'>,
  buyer: Pick<ProductUserRecord, 'id' | 'propertyId'>
): boolean {
  if (booking.buyerUserId.toLowerCase() === buyer.id.toLowerCase()) return true;
  if (buyer.propertyId && booking.propertyId.toLowerCase() === buyer.propertyId.toLowerCase()) {
    return true;
  }
  return false;
}

const SCRYPT_KEY_LEN = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
let activeScryptCount = 0;

export function getActiveScryptCount(): number {
  return activeScryptCount;
}

function scryptAsync(
  password: string,
  salt: string,
  keylen: number,
  options: crypto.ScryptOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export function hashPassword(password: string): string {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('PASSWORD_TOO_SHORT');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LEN, SCRYPT_PARAMS).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, hashHex] = parts;
  if (!/^[0-9a-f]{32}$/i.test(saltHex) || !/^[0-9a-f]{128}$/i.test(hashHex)) return false;
  try {
    const derived = await scryptAsync(password, saltHex, SCRYPT_KEY_LEN, SCRYPT_PARAMS);
    const expected = Buffer.from(hashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Audience-isolated Product Token Signing / Verification (P0-02)
// ---------------------------------------------------------------------------

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecodeStrict(input: string): Buffer | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null;
  if (input.length % 4 === 1) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const rem = padded.length % 4;
  const b64 = rem === 0 ? padded : padded + '='.repeat(4 - rem);
  const buf = Buffer.from(b64, 'base64');
  if (base64UrlEncode(buf) !== input) return null;
  return buf;
}

function computeTokenHmac(payloadB64: string, secret: string): string {
  return base64UrlEncode(crypto.createHmac('sha256', secret).update(payloadB64, 'utf8').digest());
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function signProductSessionToken(claims: ProductSessionClaims, secret: string): string {
  if (!secret || !secret.trim()) throw new Error('PRODUCT_SESSION_SECRET_REQUIRED');
  if (!STRICT_UUID_REGEX.test(claims.tenantId) || !STRICT_UUID_REGEX.test(claims.sub) || !STRICT_UUID_REGEX.test(claims.jti)) {
    throw new Error('INVALID_PRODUCT_SESSION_UUID');
  }
  if (!VALID_PRODUCT_ROLES.has(claims.role)) throw new Error('INVALID_PRODUCT_SESSION_ROLE');
  if (claims.aud !== PRODUCT_TOKEN_AUDIENCE || claims.typ !== PRODUCT_TOKEN_TYPE) {
    throw new Error('INVALID_PRODUCT_TOKEN_AUDIENCE');
  }
  if (claims.exp <= claims.iat || claims.exp - claims.iat > SESSION_TTL_SEC) {
    throw new Error('INVALID_PRODUCT_TOKEN_LIFETIME');
  }
  const canonical: ProductSessionClaims = {
    sub: claims.sub.toLowerCase(),
    tenantId: claims.tenantId.toLowerCase(),
    role: claims.role,
    aud: PRODUCT_TOKEN_AUDIENCE,
    typ: PRODUCT_TOKEN_TYPE,
    jti: claims.jti.toLowerCase(),
    iat: claims.iat,
    exp: claims.exp,
  };
  const payloadB64 = base64UrlEncode(JSON.stringify(canonical));
  return `${payloadB64}.${computeTokenHmac(payloadB64, secret)}`;
}

export function verifyProductSessionToken(
  token: string,
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000)
): ProductSessionClaims | null {
  if (!token || !secret || !secret.trim()) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;
  if (!base64UrlDecodeStrict(providedSig)) return null;
  const payloadBuf = base64UrlDecodeStrict(payloadB64);
  if (!payloadBuf) return null;

  const expectedSig = computeTokenHmac(payloadB64, secret);
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadBuf.toString('utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const raw = parsed as Partial<ProductSessionClaims>;
  if (raw.aud !== PRODUCT_TOKEN_AUDIENCE) return null;
  if (raw.typ !== PRODUCT_TOKEN_TYPE) return null;
  if (typeof raw.sub !== 'string' || !STRICT_UUID_REGEX.test(raw.sub)) return null;
  if (typeof raw.tenantId !== 'string' || !STRICT_UUID_REGEX.test(raw.tenantId)) return null;
  if (typeof raw.jti !== 'string' || !STRICT_UUID_REGEX.test(raw.jti)) return null;
  if (typeof raw.role !== 'string' || !VALID_PRODUCT_ROLES.has(raw.role)) return null;
  if (typeof raw.exp !== 'number' || !Number.isSafeInteger(raw.exp) || raw.exp <= nowSec) return null;
  if (typeof raw.iat !== 'number' || !Number.isSafeInteger(raw.iat) || raw.iat <= 0) return null;
  if (raw.iat > nowSec + MAX_IAT_FUTURE_SKEW_SEC) return null;
  if (raw.exp <= raw.iat || raw.exp - raw.iat > SESSION_TTL_SEC) return null;

  return {
    sub: raw.sub.toLowerCase(),
    tenantId: raw.tenantId.toLowerCase(),
    role: raw.role as ProductRole,
    aud: PRODUCT_TOKEN_AUDIENCE,
    typ: PRODUCT_TOKEN_TYPE,
    jti: raw.jti.toLowerCase(),
    iat: raw.iat,
    exp: raw.exp,
  };
}

// ---------------------------------------------------------------------------
// State Transition Matrices (P1-04)
// ---------------------------------------------------------------------------

export const ALLOWED_BOOKING_TRANSITIONS: Readonly<Record<BookingStatus, ReadonlySet<BookingStatus>>> = {
  OPEN: new Set(['ALLOCATED', 'CANCELLED']),
  ALLOCATED: new Set(['IN_PROGRESS', 'CANCELLED']),
  IN_PROGRESS: new Set(['RECONCILING', 'CANCELLED']),
  RECONCILING: new Set(['CLOSED', 'CANCELLED']),
  CLOSED: new Set([]),
  CANCELLED: new Set([]),
};

export const AGENCY_OPEN_ALLOCATION_STATUSES: ReadonlySet<BookingStatus> = new Set([
  'OPEN',
  'ALLOCATED',
  'IN_PROGRESS',
]);

export const ALLOWED_ASSIGNMENT_TRANSITIONS: Readonly<Record<AssignmentStatus, ReadonlySet<AssignmentStatus>>> = {
  OFFERED: new Set(['ACCEPTED', 'DECLINED', 'REPLACED']),
  ACCEPTED: new Set(['REPLACED']),
  DECLINED: new Set(['REPLACED']),
  REPLACED: new Set([]),
};

export const ALLOWED_DISPUTE_TRANSITIONS: Readonly<Record<DisputeStatus, ReadonlySet<DisputeStatus>>> = {
  OPEN: new Set(['UNDER_REVIEW', 'RESOLVED', 'REJECTED']),
  UNDER_REVIEW: new Set(['RESOLVED', 'REJECTED']),
  RESOLVED: new Set([]),
  REJECTED: new Set([]),
};

// ---------------------------------------------------------------------------
// Dev/Test Seed Identifiers (pure UUIDs matching `atithi_product_v1`)
// ---------------------------------------------------------------------------

export const DEV_TENANT_A = '11111111-1111-4111-8111-111111111111';
export const DEV_TENANT_B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const DEV_PROPERTY_A = '22222222-2222-4222-8222-222222222201';
export const DEV_PROPERTY_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01';
export const DEV_BOOKING_A_SEED = '33333333-3333-4333-8333-333333333301';

export const DEV_USER_IDS = {
  buyerA: '11111111-0001-4111-8111-111111111101',
  agencyA: '11111111-0001-4111-8111-111111111102',
  workerA1: '11111111-0001-4111-8111-111111111103',
  workerA2: '11111111-0001-4111-8111-111111111105',
  adminA: '11111111-0001-4111-8111-111111111104',
  buyerB: 'aaaaaaaa-0001-4aaa-8aaa-aaaaaaaaaa01',
  adminB: 'aaaaaaaa-0001-4aaa-8aaa-aaaaaaaaaa02',
} as const;

export const DEV_WORKER_IDS = {
  workerA1: '44444444-4444-4444-8444-444444444401',
  workerA2: '44444444-4444-4444-8444-444444444402',
} as const;

export interface DevSeedUserSpec {
  tenantId: string;
  id: string;
  email: string;
  role: ProductRole;
  displayName: string;
  propertyId: string | null;
  passwordHash: string;
}

function buildDefaultDevSeedUsers(passwordMap?: Record<string, string>): DevSeedUserSpec[] {
  const mkHash = (email: string) => {
    const provided = passwordMap?.[email];
    // Never fall back to a shared static passcode in code: if unset in dev preview,
    // generate an ephemeral per-user random secret and keep it server-side only.
    const secret =
      typeof provided === 'string' && provided.length >= 8
        ? provided
        : crypto.randomBytes(18).toString('base64url');
    return hashPassword(secret);
  };
  return [
    {
      tenantId: DEV_TENANT_A,
      id: DEV_USER_IDS.buyerA,
      email: 'buyer@grandpalace.demo',
      role: 'BUYER',
      displayName: 'Ananya Rao (Grand Palace)',
      propertyId: DEV_PROPERTY_A,
      passwordHash: mkHash('buyer@grandpalace.demo'),
    },
    {
      tenantId: DEV_TENANT_A,
      id: DEV_USER_IDS.agencyA,
      email: 'agency@deccancrew.demo',
      role: 'AGENCY',
      displayName: 'Vikram Nair (Deccan Crew)',
      propertyId: null,
      passwordHash: mkHash('agency@deccancrew.demo'),
    },
    {
      tenantId: DEV_TENANT_A,
      id: DEV_USER_IDS.workerA1,
      email: 'worker@deccancrew.demo',
      role: 'WORKER',
      displayName: 'Ravi Kumar (Banquet Captain)',
      propertyId: null,
      passwordHash: mkHash('worker@deccancrew.demo'),
    },
    {
      tenantId: DEV_TENANT_A,
      id: DEV_USER_IDS.workerA2,
      email: 'worker2@deccancrew.demo',
      role: 'WORKER',
      displayName: 'Suresh Reddy (Steward)',
      propertyId: null,
      passwordHash: mkHash('worker2@deccancrew.demo'),
    },
    {
      tenantId: DEV_TENANT_A,
      id: DEV_USER_IDS.adminA,
      email: 'admin@atithiops.demo',
      role: 'ADMIN',
      displayName: 'Ops Admin (Tenant A)',
      propertyId: null,
      passwordHash: mkHash('admin@atithiops.demo'),
    },
    {
      tenantId: DEV_TENANT_B,
      id: DEV_USER_IDS.buyerB,
      email: 'buyer@royalcourt.demo',
      role: 'BUYER',
      displayName: 'Meera Desai (Royal Court)',
      propertyId: DEV_PROPERTY_B,
      passwordHash: mkHash('buyer@royalcourt.demo'),
    },
    {
      tenantId: DEV_TENANT_B,
      id: DEV_USER_IDS.adminB,
      email: 'admin@royalcourt.demo',
      role: 'ADMIN',
      displayName: 'Ops Admin (Tenant B)',
      propertyId: null,
      passwordHash: mkHash('admin@royalcourt.demo'),
    },
  ];
}

// ---------------------------------------------------------------------------
// In-Memory ProductRepository (dev/test only — NEVER used in production)
// ---------------------------------------------------------------------------

export function createInMemoryProductRepository(options?: {
  seedUsers?: DevSeedUserSpec[];
  devPasswordMap?: Record<string, string>;
}): ProductRepository {
  const users = new Map<string, ProductUserRecord>();
  const workers = new Map<string, ProductWorkerRecord>();
  const sessions = new Map<string, ProductSessionRecord>();
  const cookieSessions = new Map<string, CookieSessionRecord>();
  const idempotency = new Map<string, IdempotencyRecord>();
  const bookings = new Map<string, ProductBooking>();
  const assignments = new Map<string, ProductAssignment>();
  const qrGrants = new Map<string, ProductQrGrant>();
  const attendance = new Map<string, ProductAttendanceEvent>();
  const reports = new Map<string, ProductReportRevision>();
  const disputes = new Map<string, ProductDispute>();
  const auditEvents: AdminUserAuditSummary[] = [];

  const tKey = (tenantId: string, id: string) => `${tenantId.toLowerCase()}:${id.toLowerCase()}`;
  const idemKey = (tenantId: string, actorId: string, op: string, key: string) =>
    `${tenantId.toLowerCase()}:${actorId.toLowerCase()}:${op}:${key}`;

  const seedNowIso = new Date().toISOString();
  const seedUsers = options?.seedUsers ?? buildDefaultDevSeedUsers(options?.devPasswordMap);
  for (const u of seedUsers) {
    users.set(tKey(u.tenantId, u.id), {
      ...u,
      email: u.email.toLowerCase(),
      active: true,
      createdAt: seedNowIso,
    });
  }

  const hashPhone = (tag: string) => crypto.createHash('sha256').update(tag, 'utf8').digest('hex');
  workers.set(tKey(DEV_TENANT_A, DEV_WORKER_IDS.workerA1), {
    tenantId: DEV_TENANT_A,
    id: DEV_WORKER_IDS.workerA1,
    userId: DEV_USER_IDS.workerA1,
    agencyId: DEV_USER_IDS.agencyA,
    displayName: 'Ravi Kumar (Banquet Captain)',
    phoneHash: hashPhone('synth-phone-ravi'),
    verified: true,
    active: true,
  });
  workers.set(tKey(DEV_TENANT_A, DEV_WORKER_IDS.workerA2), {
    tenantId: DEV_TENANT_A,
    id: DEV_WORKER_IDS.workerA2,
    userId: DEV_USER_IDS.workerA2,
    agencyId: DEV_USER_IDS.agencyA,
    displayName: 'Suresh Reddy (Steward)',
    phoneHash: hashPhone('synth-phone-suresh'),
    verified: true,
    active: true,
  });

  // Seed one realistic OPEN Tenant A booking for non-empty initial preview
  const seedStart = new Date(Date.now() + 2 * 3600_000).toISOString();
  const seedEnd = new Date(Date.now() + 8 * 3600_000).toISOString();
  bookings.set(tKey(DEV_TENANT_A, DEV_BOOKING_A_SEED), {
    id: DEV_BOOKING_A_SEED,
    tenantId: DEV_TENANT_A,
    buyerUserId: DEV_USER_IDS.buyerA,
    agencyTenantId: DEV_TENANT_A,
    propertyId: DEV_PROPERTY_A,
    title: 'Grand Ballroom Wedding Reception',
    roleCode: 'BANQUET_SERVER',
    headcount: 12,
    startsAt: seedStart,
    endsAt: seedEnd,
    status: 'OPEN',
    rowVersion: 1,
    createdAt: seedNowIso,
  });

  const decorateAssignment = (a: ProductAssignment): ProductAssignment => {
    let checkedInAt: string | null = null;
    let checkedOutAt: string | null = null;
    for (const ev of attendance.values()) {
      if (ev.tenantId === a.tenantId && ev.assignmentId === a.id) {
        if (ev.eventType === 'CHECK_IN' && (!checkedInAt || ev.recordedAt < checkedInAt)) {
          checkedInAt = ev.recordedAt;
        }
        if (ev.eventType === 'CHECK_OUT' && (!checkedOutAt || ev.recordedAt > checkedOutAt)) {
          checkedOutAt = ev.recordedAt;
        }
      }
    }
    const w = workers.get(tKey(a.tenantId, a.workerId));
    return {
      ...a,
      workerUserId: w?.userId ?? a.workerUserId,
      workerAgencyId: w?.agencyId ?? a.workerAgencyId ?? null,
      workerName: w?.displayName ?? a.workerName,
      checkedInAt,
      checkedOutAt,
    };
  };

  const countAttendanceSummary = (
    tenantId: string,
    bookingId: string
  ): { verifiedHeadcount: number; unresolvedCheckIns: number } => {
    const checkedIn = new Set<string>();
    const checkedOut = new Set<string>();
    for (const ev of attendance.values()) {
      if (ev.tenantId !== tenantId || ev.bookingId !== bookingId) continue;
      if (ev.eventType === 'CHECK_IN') checkedIn.add(ev.assignmentId);
      if (ev.eventType === 'CHECK_OUT') checkedOut.add(ev.assignmentId);
    }
    let verifiedHeadcount = 0;
    let unresolvedCheckIns = 0;
    for (const assignmentId of checkedIn) {
      if (checkedOut.has(assignmentId)) verifiedHeadcount += 1;
      else unresolvedCheckIns += 1;
    }
    return { verifiedHeadcount, unresolvedCheckIns };
  };

  const hasAssignmentAttendance = (tenantId: string, assignmentId: string): boolean => {
    for (const ev of attendance.values()) {
      if (ev.tenantId === tenantId && ev.assignmentId === assignmentId) return true;
    }
    return false;
  };

  const hasAssignmentCheckIn = (tenantId: string, assignmentId: string): boolean => {
    for (const ev of attendance.values()) {
      if (ev.tenantId === tenantId && ev.assignmentId === assignmentId && ev.eventType === 'CHECK_IN') {
        return true;
      }
    }
    return false;
  };

  // Pair only credentials created by the same login; never revoke another device.
  const cookieBearerJtis = new Map<string, string>();
  const revokeMemoryCookiePair = (digest: string, tenantId: string, now: string) => {
    const jti = cookieBearerJtis.get(digest);
    if (!jti) return;
    const k = tKey(tenantId, jti);
    const bearer = sessions.get(k);
    if (bearer && !bearer.revokedAt) sessions.set(k, { ...bearer, revokedAt: now });
  };
  const persistMemoryCookiePair = (record: CookieSessionRecord, bearer?: ProductSessionRecord) => {
    if (bearer) {
      if (bearer.tenantId !== record.tenantId || bearer.userId !== record.userId) throw new Error('SESSION_PAIR_MISMATCH');
      sessions.set(tKey(bearer.tenantId, bearer.jti), { ...bearer });
      cookieBearerJtis.set(record.sessionDigest.toLowerCase(), bearer.jti);
    }
    cookieSessions.set(record.sessionDigest.toLowerCase(), { ...record });
  };

  return {
    persistenceMode: 'memory',

    async findUsersByEmail(email, opts) {
      const normalized = email.trim().toLowerCase();
      const targetTenant = opts?.tenantId?.toLowerCase();
      return Array.from(users.values())
        .filter((u) => u.email === normalized && u.active && (!targetTenant || u.tenantId === targetTenant))
        .map((u) => ({ ...u }));
    },

    async getUserById(tenantId, userId) {
      const u = users.get(tKey(tenantId, userId));
      return u ? { ...u } : null;
    },

    async createSession(record) {
      sessions.set(tKey(record.tenantId, record.jti), { ...record });
    },

    async isSessionActive(tenantId, jti, tokenHash, expectedRole, nowSec) {
      const s = sessions.get(tKey(tenantId, jti));
      if (!s) return false;
      if (s.tokenHash !== tokenHash) return false;
      if (s.audience !== PRODUCT_TOKEN_AUDIENCE) return false;
      if (s.revokedAt !== null) return false;
      if (Date.parse(s.expiresAt) <= nowSec * 1000) return false;
      const u = users.get(tKey(tenantId, s.userId));
      return Boolean(u && u.active && u.role === expectedRole);
    },

    async revokeSession(tenantId, jti, tokenHash) {
      const key = tKey(tenantId, jti);
      const s = sessions.get(key);
      if (s && s.tokenHash === tokenHash && !s.revokedAt) {
        const revokedAt = new Date().toISOString();
        sessions.set(key, { ...s, revokedAt });
        for (const [digest, linkedJti] of cookieBearerJtis) {
          const cookie = cookieSessions.get(digest);
          if (linkedJti === jti && cookie?.tenantId === tenantId && !cookie.revokedAt) {
            cookieSessions.set(digest, { ...cookie, revokedAt, revokeReason: 'LOGOUT' });
          }
        }
      }
    },

    async createCookieSession(record, bearer) {
      persistMemoryCookiePair(record, bearer);
    },

    async lookupCookieSession(sessionDigest) {
      const s = cookieSessions.get(sessionDigest.toLowerCase());
      if (!s) return null;
      const u = users.get(tKey(s.tenantId, s.userId));
      if (!u) return null;
      return {
        session: { ...s },
        user: {
          id: u.id,
          tenantId: u.tenantId,
          role: u.role,
          displayName: u.displayName,
          propertyId: u.propertyId,
          active: u.active,
        },
      };
    },

    async touchCookieSession(tenantId, sessionDigest, lastSeenAt, idleExpiresAt) {
      const key = sessionDigest.toLowerCase();
      const s = cookieSessions.get(key);
      if (!s || s.tenantId !== tenantId.toLowerCase()) return false;
      if (s.revokedAt !== null) return false;
      const nowMs = Date.parse(lastSeenAt);
      const curIdleMs = Date.parse(s.idleExpiresAt);
      const absMs = Date.parse(s.absoluteExpiresAt);
      if (!Number.isFinite(nowMs) || nowMs >= curIdleMs || nowMs >= absMs) return false;
      const clampedIdleMs = Math.min(Math.max(Date.parse(idleExpiresAt), curIdleMs), absMs);
      cookieSessions.set(key, {
        ...s,
        lastSeenAt: new Date(Math.max(nowMs, Date.parse(s.lastSeenAt))).toISOString(),
        idleExpiresAt: new Date(clampedIdleMs).toISOString(),
      });
      return true;
    },

    async rotateCookieSession(input) {
      const oldKey = input.oldSessionDigest.toLowerCase();
      const existing = cookieSessions.get(oldKey);
      if (existing && existing.tenantId === input.tenantId.toLowerCase() && !existing.revokedAt) {
        cookieSessions.set(oldKey, {
          ...existing,
          revokedAt: input.revokedAt,
          revokeReason: 'ROTATED',
          rotatedToDigest: input.newRecord.sessionDigest.toLowerCase(),
        });
      }
      revokeMemoryCookiePair(oldKey, input.tenantId, input.revokedAt);
      persistMemoryCookiePair(input.newRecord, input.bearer);
    },

    async revokeCookieSession(input) {
      const key = input.sessionDigest.toLowerCase();
      const existing = cookieSessions.get(key);
      if (existing && existing.tenantId === input.tenantId.toLowerCase() && !existing.revokedAt) {
        cookieSessions.set(key, {
          ...existing,
          revokedAt: input.revokedAt,
          revokeReason: input.reason,
          rotatedToDigest: input.rotatedToDigest
            ? input.rotatedToDigest.toLowerCase()
            : existing.rotatedToDigest,
        });
        revokeMemoryCookiePair(key, input.tenantId, input.revokedAt);
      }
    },

    async listActiveCookieSessions(input) {
      const tid = input.tenantId.toLowerCase();
      const nowMs = Date.parse(input.nowIso);
      const currentDigest = input.currentSessionDigest?.trim().toLowerCase() ?? null;
      const items: ActiveCookieSessionItem[] = [];
      for (const s of cookieSessions.values()) {
        if (s.tenantId !== tid) continue;
        if (input.userId && s.userId !== input.userId) continue;
        if (s.revokedAt !== null) continue;
        // A cookie whose idle clock lapsed is still a live credential while its
        // paired bearer is active (bearer-only use): keep it visible/revocable.
        const cookieLive = Date.parse(s.idleExpiresAt) > nowMs && Date.parse(s.absoluteExpiresAt) > nowMs;
        if (!cookieLive) {
          const linkedJti = cookieBearerJtis.get(s.sessionDigest.toLowerCase());
          const bearer = linkedJti ? sessions.get(tKey(tid, linkedJti)) : undefined;
          const bearerLive = Boolean(bearer && bearer.revokedAt === null && Date.parse(bearer.expiresAt) > nowMs);
          if (!bearerLive) continue;
        }
        const u = users.get(tKey(tid, s.userId));
        if (!u || !u.active || u.role !== s.role) continue;
        const digest = s.sessionDigest.toLowerCase();
        items.push({
          sessionRef: deriveSessionRefHandle(digest),
          userId: s.userId,
          displayName: u.displayName,
          role: s.role,
          createdAt: s.createdAt,
          lastSeenAt: s.lastSeenAt,
          idleExpiresAt: s.idleExpiresAt,
          absoluteExpiresAt: s.absoluteExpiresAt,
          isCurrent: Boolean(currentDigest && digest === currentDigest),
        });
      }
      items.sort(
        (a, b) =>
          b.lastSeenAt.localeCompare(a.lastSeenAt) ||
          b.createdAt.localeCompare(a.createdAt) ||
          a.sessionRef.localeCompare(b.sessionRef)
      );
      return items;
    },

    async revokeCookieSessionByRef(input) {
      const tid = input.tenantId.toLowerCase();
      const targetRef = input.sessionRef.trim().toLowerCase();
      if (!SESSION_REF_REGEX.test(targetRef)) {
        return { status: 'NOT_FOUND' };
      }
      for (const [key, s] of cookieSessions.entries()) {
        if (s.tenantId !== tid) continue;
        if (s.revokedAt !== null) continue;
        // No idle/absolute skip: an unrevoked row (even idle-expired) must stay
        // selectively revocable so its paired bearer can be killed with it.
        if (deriveSessionRefHandle(s.sessionDigest) !== targetRef) continue;
        if (s.userId !== input.actorUserId && input.actorRole !== 'ADMIN') {
          return { status: 'FORBIDDEN' };
        }
        cookieSessions.set(key, {
          ...s,
          revokedAt: input.nowIso,
          revokeReason: 'REVOKED',
        });
        revokeMemoryCookiePair(key, tid, input.nowIso);
        return {
          status: 'REVOKED',
          targetDigest: s.sessionDigest.toLowerCase(),
          targetUserId: s.userId,
        };
      }
      return { status: 'NOT_FOUND' };
    },

    async revokeOtherCookieSessions(input) {
      const tid = input.tenantId.toLowerCase();
      const keepDigest = input.keepSessionDigest?.trim().toLowerCase() ?? null;
      let revokedCount = 0;
      for (const [key, s] of cookieSessions.entries()) {
        if (s.tenantId !== tid || s.userId !== input.userId) continue;
        if (s.revokedAt !== null) continue;
        // No idle/absolute skip: sweep every unrevoked row so bearer-only
        // devices (cookie idle-expired, bearer still active) are killed too.
        if (keepDigest && s.sessionDigest.toLowerCase() === keepDigest) continue;
        cookieSessions.set(key, {
          ...s,
          revokedAt: input.nowIso,
          revokeReason: 'REVOKED',
        });
        revokeMemoryCookiePair(key, tid, input.nowIso);
        revokedCount += 1;
      }
      return revokedCount;
    },

    async listTenantUsers(input) {
      const tid = input.tenantId.toLowerCase();
      const allTenantUsers = Array.from(users.values()).filter(
        (u) => u.tenantId.toLowerCase() === tid
      );
      const countsByRole: AdminUserRoleCounts = {
        ALL: allTenantUsers.length,
        ADMIN: 0,
        BUYER: 0,
        AGENCY: 0,
        WORKER: 0,
      };
      for (const u of allTenantUsers) {
        if (u.role in countsByRole) {
          countsByRole[u.role] += 1;
        }
      }

      let filtered = allTenantUsers;
      if (input.role && input.role !== 'ALL') {
        filtered = filtered.filter((u) => u.role === input.role);
      }
      if (input.active === 'true') {
        filtered = filtered.filter((u) => u.active === true);
      } else if (input.active === 'false') {
        filtered = filtered.filter((u) => u.active === false);
      }
      if (input.q && input.q.trim()) {
        const query = input.q.trim().toLowerCase();
        filtered = filtered.filter(
          (u) =>
            u.displayName.toLowerCase().includes(query) ||
            u.email.toLowerCase().includes(query)
        );
      }

      filtered.sort(
        (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
      );

      const total = filtered.length;

      let startIndex = 0;
      if (input.cursor) {
        const decoded = decodeUserCursor(input.cursor);
        if (decoded) {
          const [cursorCreatedAt, cursorId] = decoded;
          const foundIdx = filtered.findIndex(
            (u) =>
              u.createdAt < cursorCreatedAt ||
              (u.createdAt === cursorCreatedAt && u.id < cursorId)
          );
          if (foundIdx >= 0) {
            startIndex = foundIdx;
          } else {
            startIndex = filtered.length;
          }
        }
      }

      const slice = filtered.slice(startIndex, startIndex + input.limit);
      const hasMore = startIndex + input.limit < filtered.length;
      const lastItem = slice[slice.length - 1];
      const nextCursor =
        hasMore && lastItem ? encodeUserCursor(lastItem.createdAt, lastItem.id) : null;

      const items: AdminUserListItem[] = slice.map((u) => ({
        id: u.id,
        maskedEmail: maskEmail(u.email),
        displayName: u.displayName,
        role: u.role,
        propertyId: u.propertyId ?? null,
        active: u.active,
        createdAt: u.createdAt,
      }));

      return {
        items,
        nextCursor,
        total,
        countsByRole,
      };
    },

    async updateAdminUserStatus(input: UpdateAdminUserStatusInput): Promise<UpdateAdminUserStatusResult> {
      const safeReason = assertSafeAuditReason(input.reason);
      const tid = input.tenantId.toLowerCase();
      const targetId = input.targetUserId.toLowerCase();
      const actorId = input.actorUserId.toLowerCase();
      const key = tKey(tid, targetId);
      const target = users.get(key);
      if (!target || target.tenantId.toLowerCase() !== tid) {
        throw new ProductApiError(404, 'USER_NOT_FOUND');
      }
      if (!input.active && targetId === actorId) {
        throw new ProductApiError(
          409,
          'SELF_SUSPEND_FORBIDDEN',
          'You cannot suspend your own account.'
        );
      }
      if (!input.active && target.active && target.role === 'ADMIN') {
        const activeAdmins = Array.from(users.values()).filter(
          (u) => u.tenantId.toLowerCase() === tid && u.role === 'ADMIN' && u.active
        );
        if (activeAdmins.length <= 1) {
          throw new ProductApiError(
            409,
            'LAST_ADMIN_PROTECTED',
            'Cannot suspend the last active administrator in this tenant.'
          );
        }
      }

      const previousActive = target.active;
      const updatedUser: ProductUserRecord = { ...target, active: input.active };
      users.set(key, updatedUser);

      let revokedCookieSessions = 0;
      let revokedBearerSessions = 0;
      if (!input.active) {
        for (const [sKey, s] of cookieSessions.entries()) {
          if (
            s.tenantId.toLowerCase() === tid &&
            s.userId.toLowerCase() === targetId &&
            s.revokedAt === null
          ) {
            cookieSessions.set(sKey, {
              ...s,
              revokedAt: input.nowIso,
              revokeReason: 'REVOKED',
            });
            revokedCookieSessions += 1;
          }
        }
        for (const [jKey, s] of sessions.entries()) {
          if (
            s.tenantId.toLowerCase() === tid &&
            s.userId.toLowerCase() === targetId &&
            s.revokedAt === null
          ) {
            sessions.set(jKey, { ...s, revokedAt: input.nowIso });
            revokedBearerSessions += 1;
          }
        }
      }

      const action: AdminUserAuditAction = input.active ? 'USER_REACTIVATED' : 'USER_SUSPENDED';
      const auditEvent: AdminUserAuditSummary = {
        id: crypto.randomUUID(),
        tenantId: tid,
        actorId,
        action,
        targetType: 'USER',
        targetId: updatedUser.id,
        reason: safeReason,
        metadata: {
          actorId,
          targetId: updatedUser.id,
          reason: safeReason,
          previousActive,
          nextActive: input.active,
          revokedCookieSessions,
          revokedBearerSessions,
        },
        createdAt: input.nowIso,
      };
      auditEvents.push(auditEvent);

      return {
        user: {
          id: updatedUser.id,
          maskedEmail: maskEmail(updatedUser.email),
          displayName: updatedUser.displayName,
          role: updatedUser.role,
          propertyId: updatedUser.propertyId ?? null,
          active: updatedUser.active,
          createdAt: updatedUser.createdAt,
        },
        revokedCookieSessions,
        revokedBearerSessions,
        auditEvent,
      };
    },

    async updateAdminUserRole(input: UpdateAdminUserRoleInput): Promise<UpdateAdminUserRoleResult> {
      const safeReason = assertSafeAuditReason(input.reason);
      const tid = input.tenantId.toLowerCase();
      const targetId = input.targetUserId.toLowerCase();
      const actorId = input.actorUserId.toLowerCase();
      const key = tKey(tid, targetId);
      const target = users.get(key);
      if (!target || target.tenantId.toLowerCase() !== tid) {
        throw new ProductApiError(404, 'USER_NOT_FOUND');
      }
      if (targetId === actorId) {
        throw new ProductApiError(
          409,
          'SELF_ROLE_CHANGE_FORBIDDEN',
          'You cannot change your own role.'
        );
      }
      if (target.role === 'ADMIN' && target.active && input.role !== 'ADMIN') {
        const activeAdmins = Array.from(users.values()).filter(
          (u) => u.tenantId.toLowerCase() === tid && u.role === 'ADMIN' && u.active
        );
        if (activeAdmins.length <= 1) {
          throw new ProductApiError(
            409,
            'LAST_ADMIN_PROTECTED',
            'Cannot demote the last active administrator in this tenant.'
          );
        }
      }

      const previousRole = target.role;
      const updatedUser: ProductUserRecord = { ...target, role: input.role };
      users.set(key, updatedUser);

      let revokedCookieSessions = 0;
      let revokedBearerSessions = 0;
      for (const [sKey, s] of cookieSessions.entries()) {
        if (
          s.tenantId.toLowerCase() === tid &&
          s.userId.toLowerCase() === targetId &&
          s.revokedAt === null
        ) {
          cookieSessions.set(sKey, {
            ...s,
            revokedAt: input.nowIso,
            revokeReason: 'ROLE_CHANGED',
          });
          revokedCookieSessions += 1;
        }
      }
      for (const [jKey, s] of sessions.entries()) {
        if (
          s.tenantId.toLowerCase() === tid &&
          s.userId.toLowerCase() === targetId &&
          s.revokedAt === null
        ) {
          sessions.set(jKey, { ...s, revokedAt: input.nowIso });
          revokedBearerSessions += 1;
        }
      }

      const auditEvent: AdminUserAuditSummary = {
        id: crypto.randomUUID(),
        tenantId: tid,
        actorId,
        action: 'USER_ROLE_CHANGED',
        targetType: 'USER',
        targetId: updatedUser.id,
        reason: safeReason,
        metadata: {
          actorId,
          targetId: updatedUser.id,
          reason: safeReason,
          previousRole,
          nextRole: input.role,
          revokedCookieSessions,
          revokedBearerSessions,
        },
        createdAt: input.nowIso,
      };
      auditEvents.push(auditEvent);

      return {
        user: {
          id: updatedUser.id,
          maskedEmail: maskEmail(updatedUser.email),
          displayName: updatedUser.displayName,
          role: updatedUser.role,
          propertyId: updatedUser.propertyId ?? null,
          active: updatedUser.active,
          createdAt: updatedUser.createdAt,
        },
        revokedCookieSessions,
        revokedBearerSessions,
        auditEvent,
      };
    },

    async listAuditEventsForTarget(tenantId: string, targetId: string): Promise<AdminUserAuditSummary[]> {
      const tid = tenantId.toLowerCase();
      const target = targetId.toLowerCase();
      return auditEvents
        .filter((ev) => ev.tenantId === tid && ev.targetId.toLowerCase() === target)
        .map((ev) => ({ ...ev, metadata: { ...ev.metadata } }));
    },

    async getIdempotencyRecord(tenantId, actorId, operation, key) {
      const rec = idempotency.get(idemKey(tenantId, actorId, operation, key));
      return rec ? { ...rec, responseBody: { ...rec.responseBody } } : null;
    },

    async saveIdempotencyRecord(tenantId, actorId, operation, key, record) {
      idempotency.set(idemKey(tenantId, actorId, operation, key), {
        ...record,
        responseBody: { ...record.responseBody },
      });
    },

    async listBookings(tenantId, viewer, options) {
      const tid = tenantId.toLowerCase();
      let list = Array.from(bookings.values()).filter((b) => b.tenantId === tid);
      if (viewer.role === 'WORKER') {
        const assignedBookingIds = new Set<string>();
        for (const a of assignments.values()) {
          if (a.tenantId !== tid || a.status === 'REPLACED' || a.status === 'DECLINED') continue;
          const w = workers.get(tKey(tid, a.workerId));
          if (w?.userId === viewer.sub) assignedBookingIds.add(a.bookingId);
        }
        list = list.filter((b) => assignedBookingIds.has(b.id));
      } else if (viewer.role === 'BUYER') {
        const buyerUser = users.get(tKey(tid, viewer.sub));
        if (!buyerUser || !buyerUser.active) {
          return { items: [], nextCursor: null, total: 0 };
        }
        list = list.filter((b) => isBuyerAuthorizedForBooking(b, buyerUser));
      } else if (viewer.role === 'AGENCY') {
        const agencyId = viewer.sub.toLowerCase();
        list = list.filter((b) => {
          if (!b.agencyTenantId || b.agencyTenantId.toLowerCase() !== tid) return false;
          let hasActive = false;
          let hasAgencyActive = false;
          for (const a of assignments.values()) {
            if (a.tenantId.toLowerCase() !== tid || a.bookingId !== b.id) continue;
            if (a.status === 'REPLACED' || a.status === 'DECLINED') continue;
            hasActive = true;
            const w = workers.get(tKey(tid, a.workerId));
            if (w?.agencyId?.toLowerCase() === agencyId) hasAgencyActive = true;
          }
          return (!hasActive && AGENCY_OPEN_ALLOCATION_STATUSES.has(b.status)) || hasAgencyActive;
        });
      }
      list.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
      const total = list.length;
      const offset = options.cursor ? Number.parseInt(options.cursor, 10) : 0;
      const safeOffset = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
      const slice = list.slice(safeOffset, safeOffset + options.limit);
      const nextCursor =
        safeOffset + slice.length < total ? String(safeOffset + slice.length) : null;
      return { items: slice.map((b) => ({ ...b })), nextCursor, total };
    },

    async getBooking(tenantId, bookingId) {
      const b = bookings.get(tKey(tenantId, bookingId));
      return b ? { ...b } : null;
    },

    async isWorkerAssignedToBooking(tenantId, bookingId, userId) {
      const tid = tenantId.toLowerCase();
      for (const a of assignments.values()) {
        if (
          a.tenantId === tid &&
          a.bookingId === bookingId &&
          a.status !== 'REPLACED' &&
          a.status !== 'DECLINED'
        ) {
          const w = workers.get(tKey(tid, a.workerId));
          if (w?.userId === userId) return true;
        }
      }
      return false;
    },

    async createBooking(input) {
      if (input.actorRole === 'BUYER') {
        const buyerUser = users.get(tKey(input.tenantId, input.actorId));
        if (
          !buyerUser ||
          !buyerUser.active ||
          !buyerUser.propertyId ||
          input.booking.propertyId.toLowerCase() !== buyerUser.propertyId.toLowerCase()
        ) {
          throw new ProductApiError(403, 'FORBIDDEN', 'Buyer cannot create a booking for a foreign property.');
        }
      }
      const existing = idempotency.get(
        idemKey(input.tenantId, input.actorId, 'POST /api/v1/bookings', input.idempotencyKey)
      );
      if (existing) {
        if (existing.requestFingerprint !== input.requestFingerprint) {
          throw new ProductApiError(409, 'IDEMPOTENCY_CONFLICT');
        }
        return {
          status: 200,
          body: { ...existing.responseBody, idempotentReplay: true },
          idempotentReplay: true,
        };
      }
      bookings.set(tKey(input.tenantId, input.booking.id), { ...input.booking });
      const body = { booking: { ...input.booking }, idempotentReplay: false, persistenceMode: 'memory' };
      idempotency.set(
        idemKey(input.tenantId, input.actorId, 'POST /api/v1/bookings', input.idempotencyKey),
        { requestFingerprint: input.requestFingerprint, responseStatus: 201, responseBody: body }
      );
      return { status: 201, body, idempotentReplay: false };
    },

    async transitionBookingStatus(input) {
      if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
        throw new ProductApiError(400, 'EXPECTED_VERSION_REQUIRED', 'Explicit integer expectedVersion (>= 1) is required.');
      }
      const key = tKey(input.tenantId, input.bookingId);
      const current = bookings.get(key);
      if (!current) throw new ProductApiError(404, 'NOT_FOUND');
      if (input.actorRole === 'BUYER') {
        const buyerUser = users.get(tKey(input.tenantId, input.actorId));
        if (!buyerUser || !buyerUser.active || !isBuyerAuthorizedForBooking(current, buyerUser)) {
          throw new ProductApiError(403, 'FORBIDDEN');
        }
      }
      if (current.rowVersion !== input.expectedVersion) {
        throw new ProductApiError(409, 'STALE_VERSION', 'Booking was modified concurrently.');
      }
      if (!ALLOWED_BOOKING_TRANSITIONS[current.status].has(input.nextStatus)) {
        throw new ProductApiError(409, 'INVALID_STATE_TRANSITION', `${current.status} -> ${input.nextStatus}`);
      }
      if (input.nextStatus === 'ALLOCATED') {
        const hasActive = Array.from(assignments.values()).some(
          (a) =>
            a.tenantId === input.tenantId &&
            a.bookingId === input.bookingId &&
            a.status !== 'REPLACED' &&
            a.status !== 'DECLINED'
        );
        if (!hasActive) throw new ProductApiError(409, 'PRECONDITION_FAILED', 'At least one active assignment is required.');
      }
      if (input.nextStatus === 'IN_PROGRESS') {
        const hasCheckIn = Array.from(attendance.values()).some(
          (ev) => ev.tenantId === input.tenantId && ev.bookingId === input.bookingId && ev.eventType === 'CHECK_IN'
        );
        if (!hasCheckIn) {
          throw new ProductApiError(409, 'PRECONDITION_FAILED', 'At least one CHECK_IN attendance event is required.');
        }
      }
      if (input.nextStatus === 'RECONCILING') {
        const hasReport = Array.from(reports.values()).some(
          (r) => r.tenantId === input.tenantId && r.bookingId === input.bookingId
        );
        if (!hasReport) throw new ProductApiError(409, 'PRECONDITION_FAILED', 'Submit a report revision before reconciling.');
      }
      if (input.nextStatus === 'CLOSED') {
        let latest: ProductReportRevision | null = null;
        for (const r of reports.values()) {
          if (r.tenantId !== input.tenantId || r.bookingId !== input.bookingId) continue;
          if (!latest || r.revisionNo > latest.revisionNo) latest = r;
        }
        if (!latest || latest.status !== 'APPROVED') {
          throw new ProductApiError(
            409,
            'PRECONDITION_FAILED',
            'The latest report revision must be APPROVED before closing.'
          );
        }
        const { unresolvedCheckIns } = countAttendanceSummary(input.tenantId, input.bookingId);
        if (unresolvedCheckIns > 0) {
          throw new ProductApiError(
            409,
            'UNRESOLVED_ATTENDANCE',
            'Every checked-in worker must check out before closing the booking.'
          );
        }
        const expectedFp = latest.evidenceFingerprint;
        const liveFp = computeEvidenceFingerprint(
          Array.from(assignments.values()).filter(
            (a) => a.tenantId === input.tenantId && a.bookingId === input.bookingId
          ),
          Array.from(attendance.values()).filter(
            (e) => e.tenantId === input.tenantId && e.bookingId === input.bookingId
          )
        );
        if (!isValidEvidenceFingerprint(expectedFp) || expectedFp !== liveFp) {
          throw new ProductApiError(
            409,
            'STALE_REPORT_SNAPSHOT',
            'Booking evidence changed or fingerprint missing after report approval. Submit and approve a fresh revision before closing.'
          );
        }
      }
      const next: ProductBooking = { ...current, status: input.nextStatus, rowVersion: current.rowVersion + 1 };
      bookings.set(key, next);
      return { ...next };
    },

    async listAssignmentsByBooking(tenantId, bookingId) {
      return Array.from(assignments.values())
        .filter((a) => a.tenantId === tenantId && a.bookingId === bookingId)
        .sort((a, b) => a.seatNo - b.seatNo || a.createdAt.localeCompare(b.createdAt))
        .map(decorateAssignment);
    },

    async getAssignment(tenantId, assignmentId) {
      const a = assignments.get(tKey(tenantId, assignmentId));
      return a ? decorateAssignment(a) : null;
    },

    async listWorkers(tenantId) {
      return Array.from(workers.values())
        .filter((w) => w.tenantId === tenantId && w.active)
        .map((w) => ({ ...w }));
    },

    async replaceBookingAssignmentsAtomic(input) {
      if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
        throw new ProductApiError(400, 'EXPECTED_VERSION_REQUIRED', 'Explicit integer expectedVersion (>= 1) is required.');
      }
      const bKey = tKey(input.tenantId, input.bookingId);
      const booking = bookings.get(bKey);
      if (!booking) throw new ProductApiError(404, 'NOT_FOUND');
      if (booking.status === 'CLOSED' || booking.status === 'CANCELLED') {
        throw new ProductApiError(409, 'BOOKING_TERMINAL', 'Cannot modify assignments on a closed or cancelled booking.');
      }
      if (booking.rowVersion !== input.expectedVersion) {
        throw new ProductApiError(409, 'STALE_VERSION');
      }

      const seenSeats = new Set<number>();
      const seenWorkers = new Set<string>();
      for (const seat of input.seats) {
        if (!Number.isSafeInteger(seat.seatNo) || seat.seatNo < 1 || seat.seatNo > booking.headcount) {
          throw new ProductApiError(400, 'INVALID_SEAT_NO');
        }
        if (seenSeats.has(seat.seatNo)) {
          throw new ProductApiError(400, 'DUPLICATE_SEAT_NO');
        }
        seenSeats.add(seat.seatNo);
        const wid = seat.workerId.toLowerCase();
        if (seenWorkers.has(wid)) {
          throw new ProductApiError(409, 'DUPLICATE_WORKER_IN_BOOKING');
        }
        seenWorkers.add(wid);
        const w = workers.get(tKey(input.tenantId, wid));
        if (!w) {
          throw new ProductApiError(404, 'WORKER_NOT_FOUND');
        }
        if (!w.active || !w.verified || !w.agencyId) {
          throw new ProductApiError(
            409,
            'WORKER_NOT_ELIGIBLE',
            'Worker must be active, verified, and assigned to an active agency.'
          );
        }
        const agencyUser = users.get(tKey(input.tenantId, w.agencyId));
        if (!agencyUser || agencyUser.role !== 'AGENCY' || !agencyUser.active) {
          throw new ProductApiError(
            409,
            'WORKER_NOT_ELIGIBLE',
            'Worker agency does not belong to this booking tenant context.'
          );
        }
        if (input.actorRole === 'AGENCY' && w.agencyId.toLowerCase() !== input.actorId.toLowerCase()) {
          throw new ProductApiError(
            403,
            'FORBIDDEN',
            'Agency may only assign workers owned by its own agency.'
          );
        }
      }

      // P1-01: Non-ADMIN AGENCY may not overwrite/modify a booking containing another agency's active assignments
      const currentActive = Array.from(assignments.values()).filter(
        (a) =>
          a.tenantId === input.tenantId &&
          a.bookingId === input.bookingId &&
          (a.status === 'OFFERED' || a.status === 'ACCEPTED')
      );
      if (input.actorRole === 'AGENCY') {
        for (const cur of currentActive) {
          const curWorker = workers.get(tKey(input.tenantId, cur.workerId));
          if (!curWorker?.agencyId || curWorker.agencyId.toLowerCase() !== input.actorId.toLowerCase()) {
            throw new ProductApiError(
              403,
              'FORBIDDEN',
              'Agency cannot modify a booking that contains assignments owned by another agency.'
            );
          }
        }
      }

      // Check non-destructive invariant (P1-03): never remove or replace seats that already have attendance!
      const seatToIncoming = new Map(input.seats.map((s) => [s.seatNo, s.workerId.toLowerCase()]));
      for (const cur of currentActive) {
        const nextWorker = seatToIncoming.get(cur.seatNo);
        if (hasAssignmentAttendance(input.tenantId, cur.id) && nextWorker !== cur.workerId) {
          throw new ProductApiError(
            409,
            'ATTENDANCE_RECORDED_LOCKED',
            `Seat ${cur.seatNo} already has attendance events and cannot be removed or reassigned.`
          );
        }
      }

      const nowIso = new Date().toISOString();
      const keptBySeat = new Map<number, ProductAssignment>();
      for (const cur of currentActive) {
        const nextWorker = seatToIncoming.get(cur.seatNo);
        if (nextWorker === cur.workerId) {
          keptBySeat.set(cur.seatNo, cur);
          continue;
        }
        // Mark replaced non-destructively (never DELETE!)
        assignments.set(tKey(input.tenantId, cur.id), {
          ...cur,
          status: 'REPLACED',
          rowVersion: cur.rowVersion + 1,
        });
      }

      const activeResult: ProductAssignment[] = [];
      for (const seat of input.seats) {
        const kept = keptBySeat.get(seat.seatNo);
        if (kept) {
          activeResult.push(decorateAssignment(kept));
          continue;
        }
        const replaced = currentActive.find((a) => a.seatNo === seat.seatNo);
        const w = workers.get(tKey(input.tenantId, seat.workerId))!;
        const created: ProductAssignment = {
          id: crypto.randomUUID(),
          tenantId: input.tenantId,
          bookingId: input.bookingId,
          seatNo: seat.seatNo,
          workerId: w.id,
          workerUserId: w.userId,
          workerAgencyId: w.agencyId,
          workerName: w.displayName,
          status: 'OFFERED',
          replacesId: replaced?.id ?? null,
          rowVersion: 1,
          checkedInAt: null,
          checkedOutAt: null,
          createdAt: nowIso,
        };
        assignments.set(tKey(input.tenantId, created.id), created);
        activeResult.push(decorateAssignment(created));
      }

      const nextBooking: ProductBooking = {
        ...booking,
        status: booking.status === 'OPEN' ? 'ALLOCATED' : booking.status,
        rowVersion: booking.rowVersion + 1,
      };
      bookings.set(bKey, nextBooking);
      activeResult.sort((a, b) => a.seatNo - b.seatNo);
      return { booking: { ...nextBooking }, assignments: activeResult };
    },

    async updateAssignmentStatus(input) {
      if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
        throw new ProductApiError(400, 'EXPECTED_VERSION_REQUIRED', 'Explicit integer expectedVersion (>= 1) is required.');
      }
      const key = tKey(input.tenantId, input.assignmentId);
      const current = assignments.get(key);
      if (!current) throw new ProductApiError(404, 'NOT_FOUND');
      const booking = bookings.get(tKey(input.tenantId, current.bookingId));
      if (!booking) throw new ProductApiError(404, 'NOT_FOUND');
      if (booking.status === 'CLOSED' || booking.status === 'CANCELLED') {
        throw new ProductApiError(409, 'BOOKING_TERMINAL', 'Cannot modify assignments on a closed or cancelled booking.');
      }
      const w = workers.get(tKey(input.tenantId, current.workerId));
      if (input.actor.role === 'WORKER' && w?.userId !== input.actor.sub) {
        throw new ProductApiError(403, 'FORBIDDEN');
      }
      if (
        input.actor.role === 'AGENCY' &&
        (!w?.agencyId || w.agencyId.toLowerCase() !== input.actor.sub.toLowerCase())
      ) {
        throw new ProductApiError(
          403,
          'FORBIDDEN',
          'Agency may only update assignments for workers owned by its own agency.'
        );
      }
      if (current.rowVersion !== input.expectedVersion) {
        throw new ProductApiError(409, 'STALE_VERSION');
      }
      if (!ALLOWED_ASSIGNMENT_TRANSITIONS[current.status].has(input.nextStatus)) {
        throw new ProductApiError(409, 'INVALID_STATE_TRANSITION', `${current.status} -> ${input.nextStatus}`);
      }
      if (input.nextStatus === 'REPLACED' && hasAssignmentAttendance(input.tenantId, current.id)) {
        throw new ProductApiError(409, 'ATTENDANCE_RECORDED_LOCKED');
      }
      const next: ProductAssignment = {
        ...current,
        status: input.nextStatus,
        rowVersion: current.rowVersion + 1,
      };
      assignments.set(key, next);
      return decorateAssignment(next);
    },

    async createQrGrant(grant) {
      qrGrants.set(tKey(grant.tenantId, grant.jti), { ...grant });
    },

    async consumeQrGrantAndClock(input) {
      const aKey = tKey(input.tenantId, input.assignmentId);
      const assignment = assignments.get(aKey);
      if (!assignment) throw new ProductApiError(404, 'NOT_FOUND');
      const w = workers.get(tKey(input.tenantId, assignment.workerId));
      if (input.actor.role === 'WORKER' && w?.userId !== input.actor.sub) {
        throw new ProductApiError(403, 'FORBIDDEN');
      }
      if (
        input.actor.role === 'AGENCY' &&
        (!w?.agencyId || w.agencyId.toLowerCase() !== input.actor.sub.toLowerCase())
      ) {
        throw new ProductApiError(
          403,
          'FORBIDDEN',
          'Agency may only clock attendance for workers owned by its own agency.'
        );
      }
      const bKey = tKey(input.tenantId, assignment.bookingId);
      const booking = bookings.get(bKey);
      if (!booking) throw new ProductApiError(404, 'NOT_FOUND');
      if (booking.status === 'CLOSED' || booking.status === 'CANCELLED') {
        throw new ProductApiError(
          409,
          'BOOKING_TERMINAL',
          'Cannot clock in or out on a closed or cancelled booking.'
        );
      }
      assertAttendanceTimeWindow(input.purpose, booking.startsAt, booking.endsAt, input.nowIso);

      const gKey = tKey(input.tenantId, input.jti);
      const grant = qrGrants.get(gKey);
      if (!grant || grant.assignmentId !== input.assignmentId) {
        throw new ProductApiError(401, 'INVALID_QR_TOKEN', 'QR grant not found for assignment.');
      }
      if (grant.purpose !== input.purpose) {
        throw new ProductApiError(409, 'QR_PURPOSE_MISMATCH', `Token is bound to ${grant.purpose}.`);
      }
      if (grant.consumedAt !== null) {
        throw new ProductApiError(409, 'QR_ALREADY_USED', 'Single-use QR gate token has already been consumed.');
      }
      if (Date.parse(grant.expiresAt) <= Date.parse(input.nowIso)) {
        throw new ProductApiError(401, 'INVALID_QR_TOKEN', 'QR token expired.');
      }
      // P1-05: CHECK_IN requires ACCEPTED assignment; strict uniqueness per (assignment, event_type)
      if (input.purpose === 'CHECK_IN' && assignment.status !== 'ACCEPTED') {
        throw new ProductApiError(
          409,
          'ASSIGNMENT_NOT_ACCEPTED',
          'Worker must accept the assignment before clocking in.'
        );
      }
      const alreadyRecorded = Array.from(attendance.values()).some(
        (ev) =>
          ev.tenantId === input.tenantId &&
          ev.assignmentId === input.assignmentId &&
          ev.eventType === input.purpose
      );
      if (alreadyRecorded) {
        throw new ProductApiError(409, 'DUPLICATE_ATTENDANCE_EVENT', `${input.purpose} already recorded for this assignment.`);
      }
      // P1-05: Strict clock sequence — NEVER fabricate checkedInAt!
      if (input.purpose === 'CHECK_OUT' && !hasAssignmentCheckIn(input.tenantId, input.assignmentId)) {
        throw new ProductApiError(
          409,
          'INVALID_CLOCK_SEQUENCE',
          'Cannot CHECK_OUT before a recorded CHECK_IN event.'
        );
      }

      qrGrants.set(gKey, { ...grant, consumedAt: input.nowIso });
      const ev: ProductAttendanceEvent = {
        tenantId: input.tenantId,
        id: crypto.randomUUID(),
        assignmentId: assignment.id,
        bookingId: booking.id,
        eventType: input.purpose,
        qrJti: grant.jti,
        actorId: input.actor.sub,
        recordedAt: input.nowIso,
      };
      attendance.set(tKey(input.tenantId, ev.id), ev);

      let nextBooking = booking;
      if (input.purpose === 'CHECK_IN' && booking.status === 'ALLOCATED') {
        nextBooking = { ...booking, status: 'IN_PROGRESS', rowVersion: booking.rowVersion + 1 };
        bookings.set(bKey, nextBooking);
      }
      return {
        event: { ...ev },
        assignment: decorateAssignment(assignment),
        booking: { ...nextBooking },
      };
    },

    async listReportsByBooking(tenantId, bookingId) {
      return Array.from(reports.values())
        .filter((r) => r.tenantId === tenantId && r.bookingId === bookingId)
        .sort((a, b) => a.revisionNo - b.revisionNo)
        .map((r) => ({ ...r }));
    },

    async submitReportRevision(input) {
      const bKey = tKey(input.tenantId, input.bookingId);
      const booking = bookings.get(bKey);
      if (!booking) throw new ProductApiError(404, 'NOT_FOUND');
      if (booking.status === 'CLOSED' || booking.status === 'CANCELLED') {
        throw new ProductApiError(409, 'INVALID_STATE_TRANSITION');
      }
      const existing = Array.from(reports.values()).filter(
        (r) => r.tenantId === input.tenantId && r.bookingId === input.bookingId
      );
      const maxRev = existing.reduce((acc, r) => Math.max(acc, r.revisionNo), 0);
      // P1-06: Always server-compute verifiedHeadcount and store canonical SHA-256 evidence fingerprint in dedicated column
      const { verifiedHeadcount } = countAttendanceSummary(input.tenantId, input.bookingId);
      const evidenceFp = computeEvidenceFingerprint(
        Array.from(assignments.values()).filter(
          (a) => a.tenantId === input.tenantId && a.bookingId === input.bookingId
        ),
        Array.from(attendance.values()).filter(
          (e) => e.tenantId === input.tenantId && e.bookingId === input.bookingId
        )
      );
      const report: ProductReportRevision = {
        id: crypto.randomUUID(),
        tenantId: input.tenantId,
        bookingId: input.bookingId,
        revisionNo: maxRev + 1,
        submittedBy: input.actorId,
        verifiedHeadcount,
        approvedBy: null,
        status: 'SUBMITTED',
        notes: input.notes,
        evidenceFingerprint: evidenceFp,
        createdAt: new Date().toISOString(),
      };
      reports.set(tKey(input.tenantId, report.id), report);
      const nextBooking: ProductBooking =
        booking.status === 'IN_PROGRESS'
          ? { ...booking, status: 'RECONCILING', rowVersion: booking.rowVersion + 1 }
          : booking;
      if (nextBooking !== booking) bookings.set(bKey, nextBooking);
      return { report: { ...report }, booking: { ...nextBooking } };
    },

    async reviewReportRevision(input) {
      const rKey = tKey(input.tenantId, input.reportId);
      const report = reports.get(rKey);
      if (!report) throw new ProductApiError(404, 'NOT_FOUND');
      if (report.status === 'APPROVED') {
        throw new ProductApiError(409, 'REPORT_ALREADY_APPROVED', 'Approved reports are immutable.');
      }
      if (report.submittedBy === input.actorId) {
        throw new ProductApiError(403, 'SELF_APPROVAL_FORBIDDEN', 'Submitter cannot approve their own report.');
      }
      const bKey = tKey(input.tenantId, report.bookingId);
      const booking = bookings.get(bKey);
      if (!booking) throw new ProductApiError(404, 'NOT_FOUND');
      const storedFp = report.evidenceFingerprint;
      if (input.nextStatus === 'APPROVED') {
        let maxRev = report.revisionNo;
        for (const r of reports.values()) {
          if (r.tenantId === input.tenantId && r.bookingId === report.bookingId && r.revisionNo > maxRev) {
            maxRev = r.revisionNo;
          }
        }
        if (report.revisionNo < maxRev) {
          throw new ProductApiError(
            409,
            'SUPERSEDED_REPORT_REVISION',
            'Only the latest report revision may be approved.'
          );
        }
        const { verifiedHeadcount: liveVerified, unresolvedCheckIns } = countAttendanceSummary(
          input.tenantId,
          report.bookingId
        );
        const liveFp = computeEvidenceFingerprint(
          Array.from(assignments.values()).filter(
            (a) => a.tenantId === input.tenantId && a.bookingId === report.bookingId
          ),
          Array.from(attendance.values()).filter(
            (e) => e.tenantId === input.tenantId && e.bookingId === report.bookingId
          )
        );
        if (
          liveVerified !== report.verifiedHeadcount ||
          !isValidEvidenceFingerprint(storedFp) ||
          storedFp !== liveFp
        ) {
          throw new ProductApiError(
            409,
            'STALE_REPORT_SNAPSHOT',
            'Attendance or roster evidence changed or fingerprint missing after report submission. Submit a fresh report revision before approving.'
          );
        }
        // P1-04: Automatic closure on report approval requires zero unresolved CHECK_INs
        if (booking.status === 'RECONCILING' && unresolvedCheckIns > 0) {
          throw new ProductApiError(
            409,
            'UNRESOLVED_ATTENDANCE',
            'Every checked-in worker must check out before closing the booking.'
          );
        }
      }
      const nextReport: ProductReportRevision = {
        ...report,
        status: input.nextStatus,
        approvedBy: input.nextStatus === 'APPROVED' ? input.actorId : report.approvedBy,
        notes: input.notes ?? report.notes,
        evidenceFingerprint: storedFp,
      };
      reports.set(rKey, nextReport);
      const nextBooking: ProductBooking =
        input.nextStatus === 'APPROVED' && booking.status === 'RECONCILING'
          ? { ...booking, status: 'CLOSED', rowVersion: booking.rowVersion + 1 }
          : booking;
      if (nextBooking !== booking) bookings.set(bKey, nextBooking);
      return { report: { ...nextReport }, booking: { ...nextBooking } };
    },

    async listDisputesByBooking(tenantId, bookingId) {
      return Array.from(disputes.values())
        .filter((d) => d.tenantId === tenantId && d.bookingId === bookingId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((d) => ({ ...d }));
    },

    async openDispute(input) {
      const booking = bookings.get(tKey(input.tenantId, input.bookingId));
      if (!booking) throw new ProductApiError(404, 'NOT_FOUND');
      if (input.actor.role === 'WORKER') {
        const assigned = await this.isWorkerAssignedToBooking(input.tenantId, input.bookingId, input.actor.sub);
        if (!assigned) throw new ProductApiError(403, 'FORBIDDEN');
      } else if (input.actor.role === 'BUYER') {
        if (booking.buyerUserId !== input.actor.sub) throw new ProductApiError(403, 'FORBIDDEN');
      } else if (input.actor.role === 'AGENCY') {
        const isAssignedAgency = Array.from(assignments.values()).some((a) => {
          if (
            a.tenantId !== input.tenantId ||
            a.bookingId !== input.bookingId ||
            a.status === 'REPLACED' ||
            a.status === 'DECLINED'
          ) {
            return false;
          }
          const w = workers.get(tKey(input.tenantId, a.workerId));
          return w?.agencyId === input.actor.sub;
        });
        if (!isAssignedAgency) throw new ProductApiError(403, 'FORBIDDEN');
      } else if (input.actor.role !== 'ADMIN') {
        throw new ProductApiError(403, 'FORBIDDEN');
      }
      const dispute: ProductDispute = {
        id: crypto.randomUUID(),
        tenantId: input.tenantId,
        bookingId: input.bookingId,
        openedBy: input.actor.sub,
        resolvedBy: null,
        status: 'OPEN',
        evidenceNote: input.evidenceNote,
        resolutionNote: null,
        rowVersion: 1,
        createdAt: new Date().toISOString(),
      };
      disputes.set(tKey(input.tenantId, dispute.id), dispute);
      return { ...dispute };
    },

    async updateDispute(input) {
      if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
        throw new ProductApiError(400, 'EXPECTED_VERSION_REQUIRED', 'Explicit integer expectedVersion (>= 1) is required.');
      }
      const dKey = tKey(input.tenantId, input.disputeId);
      const current = disputes.get(dKey);
      if (!current) throw new ProductApiError(404, 'NOT_FOUND');
      if (current.rowVersion !== input.expectedVersion) {
        throw new ProductApiError(409, 'STALE_VERSION');
      }
      if (!ALLOWED_DISPUTE_TRANSITIONS[current.status].has(input.nextStatus)) {
        throw new ProductApiError(409, 'INVALID_STATE_TRANSITION');
      }
      if ((input.nextStatus === 'RESOLVED' || input.nextStatus === 'REJECTED') && current.openedBy === input.actorId) {
        throw new ProductApiError(403, 'SELF_RESOLUTION_FORBIDDEN', 'Dispute opener cannot resolve their own dispute.');
      }
      if ((input.nextStatus === 'RESOLVED' || input.nextStatus === 'REJECTED') && !input.resolutionNote) {
        throw new ProductApiError(400, 'RESOLUTION_NOTE_REQUIRED');
      }
      const next: ProductDispute = {
        ...current,
        status: input.nextStatus,
        resolvedBy:
          input.nextStatus === 'RESOLVED' || input.nextStatus === 'REJECTED'
            ? input.actorId
            : current.resolvedBy,
        resolutionNote: input.resolutionNote || current.resolutionNote,
        rowVersion: current.rowVersion + 1,
      };
      disputes.set(dKey, next);
      return { ...next };
    },
  };
}

// ---------------------------------------------------------------------------
// Context Initialization (P0-02, P0-03)
// ---------------------------------------------------------------------------

export interface ProductApiConfig {
  productSessionSecret?: string;
  engineSessionSecret?: string;
  qrSigningSecret?: string;
  nodeEnv?: string;
  repository?: ProductRepository;
  rateLimitState?: Map<string, number[]>;
  rateLimitMaxEntries?: number;
  globalLoginRateLimitMax?: number;
  globalLoginTimestamps?: number[];
  devPasswordMap?: Record<string, string>;
  allowedOrigins?: ReadonlySet<string>;
  nowMs?: () => number;
  adminMfaService?: AdminMfaService;
  adminMfaEncKey?: string;
  adminMfaServiceFactory?: (keyMaterial: AdminMfaKeyMaterial) => AdminMfaService;
  enforceAdminMfaStepUp?: boolean;
  authorizeAdminLogin?: (req: IncomingMessage, tenantId: string) => Promise<boolean>;
}

export interface ProductApiContext {
  productSessionSecret: string;
  qrSigningSecret: string;
  nodeEnv: string;
  repository: ProductRepository;
  rateLimitState: Map<string, number[]>;
  rateLimitMaxEntries: number;
  globalLoginRateLimitMax: number;
  globalLoginTimestamps: number[];
  allowedOrigins: ReadonlySet<string>;
  nowMs: () => number;
  adminMfaService?: AdminMfaService;
  adminMfaEncKey?: string;
  adminMfaServiceFactory?: (keyMaterial: AdminMfaKeyMaterial) => AdminMfaService;
  enforceAdminMfaStepUp?: boolean;
  authorizeAdminLogin?: (req: IncomingMessage, tenantId: string) => Promise<boolean>;
}

export function createProductApiContext(config?: ProductApiConfig): ProductApiContext {
  const nodeEnv = config?.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const rawProdSecret = (config?.productSessionSecret ?? process.env.PRODUCT_SESSION_SECRET ?? '').trim();
  const rawEngineSecret = (config?.engineSessionSecret ?? process.env.SESSION_SECRET ?? '').trim();
  const rawQrSecret = (config?.qrSigningSecret ?? process.env.QR_SIGNING_SECRET ?? '').trim();

  if (nodeEnv === 'production') {
    if (!config?.repository || config.repository.persistenceMode !== 'postgres') {
      throw new Error('DATABASE_URL_REQUIRED_IN_PRODUCTION');
    }
    if (!rawProdSecret) {
      throw new Error('PRODUCT_SESSION_SECRET_REQUIRED_IN_PRODUCTION');
    }
    if (rawProdSecret.length < MIN_SECRET_LEN) {
      throw new Error('PRODUCT_SESSION_SECRET_TOO_WEAK_IN_PRODUCTION');
    }
    if (rawEngineSecret && rawProdSecret === rawEngineSecret) {
      throw new Error('PRODUCT_SESSION_SECRET_MUST_DIFFER_FROM_SESSION_SECRET');
    }
  }

  let envDevPasswordMap: Record<string, string> | undefined = config?.devPasswordMap;
  if (!envDevPasswordMap && nodeEnv !== 'production' && process.env.PRODUCT_DEMO_PASSWORD_MAP?.trim()) {
    try {
      const parsed = JSON.parse(process.env.PRODUCT_DEMO_PASSWORD_MAP) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        envDevPasswordMap = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'string') envDevPasswordMap[k.toLowerCase()] = v;
        }
      }
    } catch {
      envDevPasswordMap = undefined;
    }
  }

  const productSessionSecret =
    rawProdSecret || (nodeEnv === 'production' ? '' : crypto.randomBytes(32).toString('hex'));
  const qrSigningSecret =
    rawQrSecret || (nodeEnv === 'production' ? '' : crypto.randomBytes(32).toString('hex'));
  const allowedOrigins = config?.allowedOrigins ?? parseOriginAllowlist(process.env.ALLOWED_ORIGINS);
  const nowMs = config?.nowMs ?? (() => Date.now());

  return {
    productSessionSecret,
    qrSigningSecret,
    nodeEnv,
    repository: config?.repository ?? createInMemoryProductRepository({ devPasswordMap: envDevPasswordMap }),
    rateLimitState: config?.rateLimitState ?? new Map<string, number[]>(),
    rateLimitMaxEntries:
      config?.rateLimitMaxEntries && Number.isSafeInteger(config.rateLimitMaxEntries) && config.rateLimitMaxEntries >= 1
        ? config.rateLimitMaxEntries
        : MAX_RATE_LIMIT_ENTRIES,
    globalLoginRateLimitMax:
      config?.globalLoginRateLimitMax &&
      Number.isSafeInteger(config.globalLoginRateLimitMax) &&
      config.globalLoginRateLimitMax >= 1
        ? config.globalLoginRateLimitMax
        : GLOBAL_LOGIN_RATE_LIMIT_MAX,
    globalLoginTimestamps: config?.globalLoginTimestamps ?? [],
    allowedOrigins,
    nowMs,
    ...(config?.adminMfaService ? { adminMfaService: config.adminMfaService } : {}),
    ...(config?.adminMfaEncKey !== undefined ? { adminMfaEncKey: config.adminMfaEncKey } : {}),
    ...(config?.adminMfaServiceFactory ? { adminMfaServiceFactory: config.adminMfaServiceFactory } : {}),
    ...(config?.authorizeAdminLogin ? { authorizeAdminLogin: config.authorizeAdminLogin } : {}),
    ...(config?.enforceAdminMfaStepUp !== undefined
      ? { enforceAdminMfaStepUp: config.enforceAdminMfaStepUp }
      : {}),
  };
}

const ADMIN_MFA_ACTION_REGEX = /^[A-Z][A-Z0-9_]{2,63}$/;
const ADMIN_MFA_STEP_UP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

const BUYER_ALLOWED_STEP_UP_ACTIONS = new Set([
  'MFA_RESET',
  'WAVE_C_APPEAL_CHECKER_DECIDE',
  'WAVE_C_BATCH2_DECIDE',
  'BOOKING_STATUS_UPDATE',
  'BOOKING_CANCEL',
  'BOOKING_CLOSE',
  'BOOKING_DISPUTE_OPEN',
  'ASSIGNMENT_GATE_TOKEN',
]);

const ADMIN_ALLOWED_STEP_UP_ACTIONS = new Set([
  'MFA_RESET',
  'WAVE_C_APPEAL_CHECKER_DECIDE',
  'WAVE_C_BATCH2_DECIDE',
  'ADMIN_USER_STATUS',
  'ADMIN_USER_ROLE',
  'SAFETY_TERMINAL_DECIDE',
  'UNIFIED_APPROVAL_DECIDE',
  'WAVE_C_PREVENTION_DECIDE',
  'FINANCE_CONTROL_DECIDE',
  'GOVERNANCE_SETTING_DECIDE',
  'BOOKING_STATUS_UPDATE',
  'BOOKING_CANCEL',
  'BOOKING_CLOSE',
  'BOOKING_DISPUTE_OPEN',
  'ASSIGNMENT_GATE_TOKEN',
]);

async function assertMfaCallerIdentity(
  ctx: ProductApiContext,
  claims: ProductSessionClaims,
  body?: Record<string, unknown>
): Promise<ProductUserRecord> {
  if (body) {
    if (
      typeof body.tenantId === 'string' &&
      body.tenantId.trim() &&
      body.tenantId.trim().toLowerCase() !== claims.tenantId.toLowerCase()
    ) {
      throw new ProductApiError(
        403,
        'FORBIDDEN',
        'Cross-tenant MFA operation is forbidden.'
      );
    }
    if (
      typeof body.userId === 'string' &&
      body.userId.trim() &&
      body.userId.trim().toLowerCase() !== claims.sub.toLowerCase()
    ) {
      throw new ProductApiError(
        403,
        'FORBIDDEN',
        'Cross-user MFA operation is forbidden.'
      );
    }
  }

  const caller = await ctx.repository.getUserById(claims.tenantId, claims.sub);
  if (
    !caller ||
    !caller.active ||
    caller.tenantId.toLowerCase() !== claims.tenantId.toLowerCase() ||
    caller.id.toLowerCase() !== claims.sub.toLowerCase() ||
    caller.role !== claims.role
  ) {
    throw new ProductApiError(
      403,
      'FORBIDDEN',
      'Authenticated principal is inactive or does not belong to the asserted tenant.'
    );
  }
  return caller;
}

async function assertTenantOwnedBookingForStepUp(
  ctx: ProductApiContext,
  claims: ProductSessionClaims,
  caller: ProductUserRecord,
  bookingId: string
): Promise<void> {
  const booking = await ctx.repository.getBooking(claims.tenantId, bookingId.toLowerCase());
  if (!booking || booking.tenantId.toLowerCase() !== claims.tenantId.toLowerCase()) {
    throw new ProductApiError(
      403,
      'STEP_UP_TARGET_FORBIDDEN',
      'Referenced booking does not belong to this tenant.'
    );
  }
  if (claims.role === 'BUYER' && !isBuyerAuthorizedForBooking(booking, caller)) {
    throw new ProductApiError(
      403,
      'STEP_UP_TARGET_FORBIDDEN',
      'Buyer may only request step-up grants for bookings owned by its own account or property.'
    );
  }
}

async function validateStepUpActionAndTarget(input: {
  ctx: ProductApiContext;
  claims: ProductSessionClaims;
  caller: ProductUserRecord;
  action: string;
  targetMethod: string;
  targetPath: string;
  rawTargetId: unknown;
}): Promise<{ targetId: string | null }> {
  const { ctx, claims, caller, action, targetMethod, targetPath, rawTargetId } = input;
  const suppliedTargetId =
    typeof rawTargetId === 'string' && rawTargetId.trim() ? rawTargetId.trim() : null;

  if (claims.role === 'BUYER') {
    if (!BUYER_ALLOWED_STEP_UP_ACTIONS.has(action)) {
      throw new ProductApiError(
        403,
        'STEP_UP_ACTION_FORBIDDEN',
        `Action "${action}" is not permitted for BUYER step-up grants.`
      );
    }
  } else if (claims.role === 'ADMIN') {
    if (!ADMIN_ALLOWED_STEP_UP_ACTIONS.has(action)) {
      throw new ProductApiError(
        403,
        'STEP_UP_ACTION_FORBIDDEN',
        `Action "${action}" is not permitted for ADMIN step-up grants.`
      );
    }
  } else if (claims.role === 'AGENCY') {
    if (action !== 'WAVE_C_BATCH3_DECIDE' && action !== 'MFA_RESET') throw new ProductApiError(403,'STEP_UP_ACTION_FORBIDDEN','Agency MFA action forbidden.');
  } else {
    throw new ProductApiError(403, 'FORBIDDEN', 'Role not permitted for MFA step-up.');
  }

  if (action === 'MFA_RESET') {
    if (suppliedTargetId && suppliedTargetId.toLowerCase() !== claims.sub.toLowerCase()) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        'MFA_RESET step-up grant targetId must match the authenticated user.'
      );
    }
    return { targetId: claims.sub };
  }

  if (/[?#]|\/\.\.(\/|$)/.test(targetPath)) {
    throw new ProductApiError(
      400,
      'INVALID_STEP_UP_TARGET',
      'Step-up target path must be a canonical API route without query or traversal segments.'
    );
  }

  const requireMatchedUuidTarget = (pathParamRaw: string): string => {
    const pathId = safeDecodePathParam(pathParamRaw);
    if (!pathId || !STRICT_UUID_REGEX.test(pathId)) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        'Step-up target path must reference a valid UUID resource.'
      );
    }
    const normalizedPathId = pathId.toLowerCase();
    if (!suppliedTargetId || !STRICT_UUID_REGEX.test(suppliedTargetId)) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        'A valid UUID targetId matching the route resource is required.'
      );
    }
    if (suppliedTargetId.toLowerCase() !== normalizedPathId) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        'Step-up targetId does not match target route resource.'
      );
    }
    return normalizedPathId;
  };

  if (
    action === 'BOOKING_STATUS_UPDATE' ||
    action === 'BOOKING_CANCEL' ||
    action === 'BOOKING_CLOSE'
  ) {
    const patchMatch = targetPath.match(/^\/api\/v1\/bookings\/([^/]+)$/i);
    const subMatch = targetPath.match(/^\/api\/v1\/bookings\/([^/]+)\/(status|cancel|close)$/i);
    const okRoute =
      (targetMethod === 'PATCH' && patchMatch !== null) ||
      (targetMethod === 'POST' && subMatch !== null);
    if (!okRoute) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        `Action "${action}" requires a matching booking route and method.`
      );
    }
    const bookingId = requireMatchedUuidTarget((patchMatch ?? subMatch)![1]);
    await assertTenantOwnedBookingForStepUp(ctx, claims, caller, bookingId);
    return { targetId: bookingId };
  }

  if (action === 'BOOKING_DISPUTE_OPEN') {
    const disputeMatch = targetPath.match(/^\/api\/v1\/bookings\/([^/]+)\/disputes$/i);
    if (targetMethod !== 'POST' || !disputeMatch) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        'BOOKING_DISPUTE_OPEN requires POST /api/v1/bookings/:id/disputes.'
      );
    }
    const bookingId = requireMatchedUuidTarget(disputeMatch[1]);
    await assertTenantOwnedBookingForStepUp(ctx, claims, caller, bookingId);
    return { targetId: bookingId };
  }

  if (action === 'ASSIGNMENT_GATE_TOKEN') {
    const gateMatch = targetPath.match(/^\/api\/v1\/assignments\/([^/]+)\/gate-token$/i);
    if (targetMethod !== 'POST' || !gateMatch) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        'ASSIGNMENT_GATE_TOKEN requires POST /api/v1/assignments/:id/gate-token.'
      );
    }
    const assignmentId = requireMatchedUuidTarget(gateMatch[1]);
    const assignment = await ctx.repository.getAssignment(claims.tenantId, assignmentId);
    if (!assignment || assignment.tenantId.toLowerCase() !== claims.tenantId.toLowerCase()) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        'Referenced assignment does not belong to this tenant.'
      );
    }
    await assertTenantOwnedBookingForStepUp(ctx, claims, caller, assignment.bookingId);
    return { targetId: assignmentId };
  }

  if (action === 'ADMIN_USER_STATUS' || action === 'ADMIN_USER_ROLE') {
    const expectedSub = action === 'ADMIN_USER_STATUS' ? 'status' : 'role';
    const userMatch = targetPath.match(/^\/api\/v1\/admin\/users\/([^/]+)\/(status|role)$/i);
    if (
      targetMethod !== 'POST' ||
      !userMatch ||
      userMatch[2].toLowerCase() !== expectedSub
    ) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        `Action "${action}" requires POST /api/v1/admin/users/:id/${expectedSub}.`
      );
    }
    const targetUserId = requireMatchedUuidTarget(userMatch[1]);
    const targetUser = await ctx.repository.getUserById(claims.tenantId, targetUserId);
    if (!targetUser || targetUser.tenantId.toLowerCase() !== claims.tenantId.toLowerCase()) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        'Target user does not belong to this tenant.'
      );
    }
    return { targetId: targetUserId };
  }

  if (action === 'SAFETY_TERMINAL_DECIDE') {
    const safetyMatch = targetPath.match(
      /^\/api\/v1\/safety\/(?:incidents|sos|appeals)\/([^/]+)\/decide$/i
    );
    if (targetMethod !== 'POST' || !safetyMatch) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        'SAFETY_TERMINAL_DECIDE requires POST /api/v1/safety/{incidents|sos|appeals}/:id/decide.'
      );
    }
    const targetId = requireMatchedUuidTarget(safetyMatch[1]);
    return { targetId };
  }

  if (action === 'FINANCE_CONTROL_DECIDE') {
    // Route must match finance-controls proposal decide exactly (financeControlsApi.ts POST /proposals/:id/decide).
    const decideMatch = targetPath.match(
      /^\/api\/v1\/finance-controls\/proposals\/([^/]+)\/decide$/i
    );
    if (targetMethod !== 'POST' || !decideMatch) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        'FINANCE_CONTROL_DECIDE requires POST /api/v1/finance-controls/proposals/:id/decide.'
      );
    }
    const targetId = requireMatchedUuidTarget(decideMatch[1]);
    return { targetId };
  }

  if (action === 'GOVERNANCE_SETTING_DECIDE') {
    // Route must match governance-settings proposal decide exactly (governanceSettingsApi.ts POST /proposals/:id/decide).
    const decideMatch = targetPath.match(/^\/api\/v1\/governance-settings\/proposals\/([^/]+)\/decide$/i);
    if (targetMethod !== 'POST' || !decideMatch) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        'GOVERNANCE_SETTING_DECIDE requires POST /api/v1/governance-settings/proposals/:id/decide.'
      );
    }
    const targetId = requireMatchedUuidTarget(decideMatch[1]);
    return { targetId };
  }

  if (action === 'WAVE_C_BATCH3_DECIDE') {
    const match=targetPath.match(/^\/api\/v1\/wave-c-bindings\/agency\/(?:onboarding\/agreements|disputes\/appeals)\/([^/]+)\/decide$/);
    if(claims.role!=='AGENCY'||targetMethod!=='POST'||!match) throw new ProductApiError(403,'STEP_UP_TARGET_FORBIDDEN','Invalid agency review target.');
    return {targetId:requireMatchedUuidTarget(match[1])};
  }
  if (action === 'WAVE_C_BATCH2_DECIDE') {
    const match=targetPath.match(/^\/api\/v1\/wave-c-bindings\/(admin\/(?:approvals\/(?:rate-cards|credit-limits|payout-releases|waivers)|finance\/month-close|disputes\/arbitration|compliance\/(?:retention|certifications)|tenants\/(?:provisioning|rollouts)|access\/mfa-policy)|buyer\/approvals\/(?:early-release|break-rules|headcount-edits))\/([^/]+)\/decide$/);
    if(targetMethod!=='POST'||!match) throw new ProductApiError(403,'STEP_UP_TARGET_FORBIDDEN','Invalid local review target.');
    return {targetId:requireMatchedUuidTarget(match[2])};
  }
  if (action === 'WAVE_C_PREVENTION_DECIDE') {
    const match=targetPath.match(/^\/api\/v1\/wave-c-bindings\/admin\/disputes\/preventive-actions\/([^/]+)\/decide$/);
    if(targetMethod!=='POST'||!match) throw new ProductApiError(403,'STEP_UP_TARGET_FORBIDDEN','Invalid prevention-plan decision target.');
    return {targetId:requireMatchedUuidTarget(match[1])};
  }
  if (action === 'UNIFIED_APPROVAL_DECIDE') {
    const approvalMatch = targetPath.match(/^\/api\/v1\/approvals\/[^/]+\/([^/]+)\/decide$/i);
    if (targetMethod !== 'POST' || !approvalMatch) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        'UNIFIED_APPROVAL_DECIDE requires POST /api/v1/approvals/:kind/:id/decide.'
      );
    }
    const targetId = requireMatchedUuidTarget(approvalMatch[1]);
    return { targetId };
  }

  if (action === 'WAVE_C_APPEAL_CHECKER_DECIDE') {
    // Cross-org checker: an ADMIN or BUYER decides an AGENCY-filed review (maker != checker). Covers agency
    // onboarding agreements, agency appeal reviews, and stub-gap appeal responses.
    const match = targetPath.match(/^\/api\/v1\/(?:wave-c-bindings\/agency\/(?:disputes\/appeals|onboarding\/agreements)|stub-gap-pack-b\/appeal-responses)\/([^/]+)\/decide$/);
    if ((claims.role !== 'ADMIN' && claims.role !== 'BUYER') || targetMethod !== 'POST' || !match) {
      throw new ProductApiError(
        403,
        'STEP_UP_TARGET_FORBIDDEN',
        'WAVE_C_APPEAL_CHECKER_DECIDE requires POST /api/v1/wave-c-bindings/agency/disputes/appeals/:id/decide by ADMIN or BUYER.'
      );
    }
    return { targetId: requireMatchedUuidTarget(match[1]) };
  }

  throw new ProductApiError(403, 'STEP_UP_ACTION_FORBIDDEN', 'Step-up action is not permitted.');
}

export function isAdminMfaStepUpEnforced(
  ctx: Pick<ProductApiContext, 'nodeEnv' | 'enforceAdminMfaStepUp'>
): boolean {
  if (typeof ctx.enforceAdminMfaStepUp === 'boolean') return ctx.enforceAdminMfaStepUp;
  const raw = process.env.ENFORCE_ADMIN_MFA_STEP_UP?.trim().toLowerCase();
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return ctx.nodeEnv === 'production';
}

export function getOrInitAdminMfaService(ctx: ProductApiContext): AdminMfaService {
  if (ctx.adminMfaService) return ctx.adminMfaService;
  const keyMaterial = resolveAdminMfaKeyMaterial({
    encKey: ctx.adminMfaEncKey,
    productSessionSecret: ctx.productSessionSecret,
    nodeEnv: ctx.nodeEnv,
  });
  const created = ctx.adminMfaServiceFactory
    ? ctx.adminMfaServiceFactory(keyMaterial)
    : createInMemoryAdminMfaService({ keyMaterial });
  ctx.adminMfaService = created;
  return created;
}

export function resolveSessionDigestForMfa(auth: {
  authMethod: 'bearer' | 'cookie';
  tokenHash: string;
  cookieSession?: { sessionDigest: string };
}): string {
  return auth.authMethod === 'cookie' && auth.cookieSession
    ? auth.cookieSession.sessionDigest
    : auth.tokenHash;
}

function resolveSessionExpiresIsoForMfa(
  auth: {
    authMethod: 'bearer' | 'cookie';
    claims: ProductSessionClaims;
    cookieSession?: { absoluteExpiresAt: string };
  },
  nowMs: number
): string {
  const candidate =
    auth.authMethod === 'cookie' && auth.cookieSession
      ? auth.cookieSession.absoluteExpiresAt
      : new Date(auth.claims.exp * 1000).toISOString();
  const parsedMs = Date.parse(candidate);
  if (Number.isFinite(parsedMs) && parsedMs > nowMs) return candidate;
  return new Date(nowMs + 5 * 60 * 1000).toISOString();
}

// ---------------------------------------------------------------------------
// HTTP Helpers
// ---------------------------------------------------------------------------

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
    ...(extraHeaders ?? {}),
  });
  res.end(payload);
}

/**
 * RFC 9110 §15.5.6 single point of truth for method-not-allowed responses in this router.
 * The `Allow` header is mandatory-by-convention on a 405 and is derived from the same
 * `LEGACY_ROUTE_METHODS` table that answers the request, so it can never drift from the methods
 * the router actually accepts. The body keeps the established `{ error, allow }` envelope.
 */
export function sendMethodNotAllowed(res: ServerResponse, allow: readonly string[]): void {
  sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', allow: [...allow] }, { Allow: formatMethodAllowList(allow) });
}

function readJsonObject(req: IncomingMessage): Promise<
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: number; error: string }
> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        done = true;
        req.resume();
        resolve({ ok: false, status: 413, error: 'PAYLOAD_TOO_LARGE' });
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        resolve({ ok: true, value: {} });
        return;
      }
      try {
        const parsed = JSON.parse(text) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          resolve({ ok: false, status: 400, error: 'INVALID_JSON_OBJECT' });
          return;
        }
        resolve({ ok: true, value: parsed as Record<string, unknown> });
      } catch {
        resolve({ ok: false, status: 400, error: 'INVALID_JSON_PAYLOAD' });
      }
    });
    req.on('error', () => {
      if (!done) {
        done = true;
        resolve({ ok: false, status: 400, error: 'REQUEST_STREAM_ERROR' });
      }
    });
  });
}

export function headerValue(req: IncomingMessage, name: string): string | undefined {
  const raw = req.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0];
  return typeof raw === 'string' ? raw : undefined;
}

/** A malformed-but-present credential is not an anonymous request. */
export function hasProductRequestCredentials(req: IncomingMessage): boolean {
  if (req.headers.authorization !== undefined) return true;
  const cookie = req.headers.cookie;
  const header = Array.isArray(cookie) ? cookie.join('; ') : cookie ?? '';
  return header.split(';').some((pair) => pair.split('=', 1)[0].trim() === SESSION_COOKIE_NAME);
}

function extractBearerToken(req: IncomingMessage): string | null {
  // Node can discard duplicate Authorization headers in req.headers. Reject them
  // using rawHeaders as well, and reject malformed/whitespace-bearing tokens.
  const raw = req.headers.authorization;
  const authHeaderCount = req.rawHeaders?.filter(
    (part, index) => index % 2 === 0 && part.toLowerCase() === 'authorization'
  ).length ?? 0;
  if (authHeaderCount > 1 || typeof raw !== 'string') return null;
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(raw);
  return match?.[1] ?? null;
}

function safeDecodePathParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function parseIsoTimestamp(val: unknown): string | null {
  if (typeof val !== 'string' || !val.trim()) return null;
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function parseRequiredVersion(
  val: unknown
): { ok: true; version: number } | { ok: false; error: 'EXPECTED_VERSION_REQUIRED' | 'INVALID_EXPECTED_VERSION' } {
  if (val === undefined || val === null) {
    return { ok: false, error: 'EXPECTED_VERSION_REQUIRED' };
  }
  if (typeof val !== 'number' || !Number.isSafeInteger(val) || val < 1) {
    return { ok: false, error: 'INVALID_EXPECTED_VERSION' };
  }
  return { ok: true, version: val };
}

// P1-12: Bounded login rate-limiter map (never evicts active locked-out keys) + explicit global cap
function checkLoginRateLimit(
  state: Map<string, number[]>,
  key: string,
  nowMs: number,
  options: {
    maxEntries: number;
    globalTimestamps: number[];
    globalMax: number;
  }
): { allowed: true } | { allowed: false; retryAfterSec: number; scope: 'KEY' | 'GLOBAL' | 'CAPACITY' } {
  const cutoff = nowMs - LOGIN_RATE_LIMIT_WINDOW_MS;

  // 1. Explicit global auth-attempt cap across all callers
  let writeIdx = 0;
  for (let i = 0; i < options.globalTimestamps.length; i += 1) {
    if (options.globalTimestamps[i] > cutoff) {
      options.globalTimestamps[writeIdx] = options.globalTimestamps[i];
      writeIdx += 1;
    }
  }
  options.globalTimestamps.length = writeIdx;
  if (options.globalTimestamps.length >= options.globalMax) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((options.globalTimestamps[0] + LOGIN_RATE_LIMIT_WINDOW_MS - nowMs) / 1000)
    );
    return { allowed: false, retryAfterSec, scope: 'GLOBAL' };
  }

  // 2. Prune expired entries/timestamps from bounded map
  for (const [k, timestamps] of state) {
    const kept = timestamps.filter((t) => t > cutoff);
    if (kept.length === 0) {
      state.delete(k);
    } else if (kept.length !== timestamps.length) {
      state.set(k, kept);
    }
  }

  const existing = (state.get(key) ?? []).filter((t) => t > cutoff);
  if (existing.length >= LOGIN_RATE_LIMIT_MAX) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((existing[0] + LOGIN_RATE_LIMIT_WINDOW_MS - nowMs) / 1000)
    );
    state.set(key, existing);
    return { allowed: false, retryAfterSec, scope: 'KEY' };
  }

  // 3. Enforce map cap WITHOUT evicting ANY unexpired entry (expired entries were pruned in step 2)
  if (!state.has(key) && state.size >= options.maxEntries) {
    let earliestUnlockMs = Number.POSITIVE_INFINITY;
    for (const [, timestamps] of state) {
      if (timestamps[0] < earliestUnlockMs) {
        earliestUnlockMs = timestamps[0];
      }
    }
    const retryAfterSec = Number.isFinite(earliestUnlockMs)
      ? Math.max(1, Math.ceil((earliestUnlockMs + LOGIN_RATE_LIMIT_WINDOW_MS - nowMs) / 1000))
      : 60;
    return { allowed: false, retryAfterSec, scope: 'CAPACITY' };
  }

  existing.push(nowMs);
  state.set(key, existing);
  options.globalTimestamps.push(nowMs);
  return { allowed: true };
}

function getClientRateKey(req: IncomingMessage, email: string): string {
  const ip = (req.socket?.remoteAddress ?? 'local').slice(0, 64);
  return `${ip}:${email.slice(0, 128)}`;
}

export async function authenticateProductRequest(
  req: IncomingMessage,
  ctx: ProductApiContext
): Promise<
  | {
      ok: true;
      claims: ProductSessionClaims;
      tokenHash: string;
      authMethod: 'bearer' | 'cookie';
      cookieSession?: {
        sessionDigest: string;
        createdAt: string;
        idleExpiresAt: string;
        absoluteExpiresAt: string;
      };
    }
  | {
      ok: false;
      status: 401 | 403;
      error:
        | 'UNAUTHORIZED'
        | 'TOKEN_REVOKED'
        | 'SESSION_IDLE_TIMEOUT'
        | 'SESSION_EXPIRED'
        | 'ORIGIN_FORBIDDEN'
        | 'CSRF_INVALID';
      reason?: string;
    }
> {
  const nowMs = ctx.nowMs();
  const nowSec = Math.floor(nowMs / 1000);
  const hasAuthorization = req.headers.authorization !== undefined;
  const cookieHeader = req.headers.cookie;
  const cookieText = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader ?? '';
  const hasSessionCookie = cookieText.split(';').some(
    (part) => part.split('=', 1)[0].trim() === SESSION_COOKIE_NAME
  );

  // Credential modes are mutually exclusive. Neither a conflicting credential nor
  // malformed Authorization is allowed to fall back to another identity.
  if (hasAuthorization && hasSessionCookie) {
    return { ok: false, status: 401, error: 'UNAUTHORIZED' };
  }
  if (hasAuthorization) {
    const bearerToken = extractBearerToken(req);
    if (!bearerToken) return { ok: false, status: 401, error: 'UNAUTHORIZED' };
    const claims = verifyProductSessionToken(bearerToken, ctx.productSessionSecret, nowSec);
    if (!claims) return { ok: false, status: 401, error: 'UNAUTHORIZED' };
    const tokHash = hashToken(bearerToken);
    const active = await ctx.repository.isSessionActive(
      claims.tenantId,
      claims.jti,
      tokHash,
      claims.role,
      nowSec
    );
    if (!active) return { ok: false, status: 401, error: 'TOKEN_REVOKED' };
    return { ok: true, claims, tokenHash: tokHash, authMethod: 'bearer' };
  }

  // Cookie fallback (__Host-ao_session)
  const rawCookie = extractSessionCookieFromRequest(req);
  if (!rawCookie) return { ok: false, status: 401, error: 'UNAUTHORIZED' };
  const sessionDigest = hashCookieSessionToken(rawCookie);
  const lookup = await ctx.repository.lookupCookieSession(sessionDigest);
  if (!lookup) return { ok: false, status: 401, error: 'UNAUTHORIZED' };

  const validity = evaluateCookieSessionValidity(
    {
      role: lookup.session.role,
      createdAt: lookup.session.createdAt,
      idleExpiresAt: lookup.session.idleExpiresAt,
      absoluteExpiresAt: lookup.session.absoluteExpiresAt,
      revokedAt: lookup.session.revokedAt,
      userActive: lookup.user.active,
      userRole: lookup.user.role,
    },
    nowMs
  );
  if (!validity.valid) {
    if (lookup.session.revokedAt === null) {
      await ctx.repository.revokeCookieSession({
        tenantId: lookup.session.tenantId,
        sessionDigest,
        reason: validity.reason,
        revokedAt: new Date(nowMs).toISOString(),
      });
    }
    if (validity.reason === 'IDLE_TIMEOUT') {
      return {
        ok: false,
        status: 401,
        error: 'SESSION_IDLE_TIMEOUT',
        reason: 'Session expired due to inactivity.',
      };
    }
    if (validity.reason === 'ABSOLUTE_EXPIRED') {
      return {
        ok: false,
        status: 401,
        error: 'SESSION_EXPIRED',
        reason: 'Session exceeded maximum 8-hour lifetime.',
      };
    }
    return { ok: false, status: 401, error: 'TOKEN_REVOKED' };
  }

  // Enforce strict Origin + session-bound CSRF BEFORE touching sliding idle timeout
  if (isStateChangingMethod(req.method)) {
    const originCheck = validateSameOriginRequest(req, {
      nodeEnv: ctx.nodeEnv,
      allowedOrigins: ctx.allowedOrigins,
    });
    if (!originCheck.ok) {
      return {
        ok: false,
        status: 403,
        error: 'ORIGIN_FORBIDDEN',
        reason: originCheck.reason,
      };
    }
    const csrfHeader = headerValue(req, 'x-csrf-token');
    if (!verifyCsrfToken(csrfHeader, sessionDigest, ctx.productSessionSecret)) {
      return {
        ok: false,
        status: 403,
        error: 'CSRF_INVALID',
        reason: 'Missing or invalid X-CSRF-Token header.',
      };
    }
  }

  const touched = await ctx.repository.touchCookieSession(
    lookup.session.tenantId,
    sessionDigest,
    validity.lastSeenAtIso,
    validity.nextIdleExpiresAtIso
  );
  if (!touched) {
    return { ok: false, status: 401, error: 'TOKEN_REVOKED' };
  }

  const createdAtSec = Math.floor(Date.parse(lookup.session.createdAt) / 1000);
  const absExpSec = Math.floor(Date.parse(lookup.session.absoluteExpiresAt) / 1000);
  const claims: ProductSessionClaims = {
    sub: lookup.session.userId,
    tenantId: lookup.session.tenantId,
    role: lookup.session.role,
    aud: PRODUCT_TOKEN_AUDIENCE,
    typ: PRODUCT_TOKEN_TYPE,
    jti: sessionDigest,
    iat: createdAtSec,
    exp: absExpSec,
  };
  return {
    ok: true,
    claims,
    tokenHash: sessionDigest,
    authMethod: 'cookie',
    cookieSession: {
      sessionDigest,
      createdAt: lookup.session.createdAt,
      idleExpiresAt: validity.nextIdleExpiresAtIso,
      absoluteExpiresAt: lookup.session.absoluteExpiresAt,
    },
  };
}

function ensureRole(claims: ProductSessionClaims, allowed: readonly ProductRole[]): void {
  if (!allowed.includes(claims.role)) {
    throw new ProductApiError(403, 'FORBIDDEN');
  }
}

// ---------------------------------------------------------------------------
// Main 15-Route Handler
// ---------------------------------------------------------------------------

// Methods accepted by the legacy core routes. This table mirrors — path family for path family — every handler
// regex and method check inside handleProductApiRequest, so that no handled route can fall through to the
// generic 404 with a wrong method. RFC 9110 §15.5.6 requires the target resource to advertise the set of methods
// it supports on a 405, and §9.3.1 makes Allow a plain comma-separated list in canonical upper-case spelling.
// The check is reached only after authenticateProductRequest (401, and 403 Origin/CSRF on state-changing methods)
// has run, so auth, MFA step-up and CSRF can never be bypassed by a 405. Unknown paths keep the 404 fallback and
// HEAD keeps its existing 404 behaviour (server/productLegacyMethodNotAllowed.test.ts pins both).
const LEGACY_ROUTE_METHODS: ReadonlyArray<{ readonly pattern: RegExp; readonly allow: readonly string[] }> = [
  // ── Session lifecycle ─────────────────────────────────────────────────────
  { pattern: /^\/api\/v1\/auth\/login$/, allow: ['POST'] },
  { pattern: /^\/api\/v1\/auth\/logout$/, allow: ['POST'] },
  { pattern: /^\/api\/v1\/auth\/session$/, allow: ['GET'] },
  // ── Admin MFA enrolment, verification and step-up grants ──────────────────
  { pattern: /^\/api\/v1\/auth\/mfa\/status$/, allow: ['GET'] },
  { pattern: /^\/api\/v1\/auth\/mfa\/enroll\/start$/, allow: ['POST'] },
  { pattern: /^\/api\/v1\/auth\/mfa\/enroll\/confirm$/, allow: ['POST'] },
  { pattern: /^\/api\/v1\/auth\/mfa\/verify$/, allow: ['POST'] },
  { pattern: /^\/api\/v1\/auth\/mfa\/recover$/, allow: ['POST'] },
  { pattern: /^\/api\/v1\/auth\/mfa\/step-up$/, allow: ['POST'] },
  // ── Durable cookie-session inventory and revocation ───────────────────────
  { pattern: /^\/api\/v1\/auth\/sessions$/, allow: ['GET'] },
  { pattern: /^\/api\/v1\/auth\/sessions\/revoke-others$/, allow: ['POST'] },
  { pattern: /^\/api\/v1\/auth\/sessions\/[^/]+\/revoke$/, allow: ['POST'] },
  // ── ADMIN user directory mutations ────────────────────────────────────────
  { pattern: /^\/api\/v1\/admin\/users$/, allow: ['GET'] },
  { pattern: /^\/api\/v1\/admin\/users\/[^/]+\/status$/, allow: ['POST'] },
  { pattern: /^\/api\/v1\/admin\/users\/[^/]+\/role$/, allow: ['POST'] },
  // ── Core booking / assignment / report / dispute resources ────────────────
  { pattern: /^\/api\/v1\/me$/, allow: ['GET'] },
  { pattern: /^\/api\/v1\/bookings$/, allow: ['GET', 'POST'] },
  { pattern: /^\/api\/v1\/bookings\/[^/]+$/, allow: ['GET', 'PATCH'] },
  { pattern: /^\/api\/v1\/bookings\/[^/]+\/assignments$/, allow: ['PUT'] },
  { pattern: /^\/api\/v1\/assignments\/[^/]+$/, allow: ['PATCH'] },
  { pattern: /^\/api\/v1\/assignments\/[^/]+\/gate-token$/, allow: ['POST'] },
  { pattern: /^\/api\/v1\/assignments\/[^/]+\/clock$/, allow: ['POST'] },
  { pattern: /^\/api\/v1\/bookings\/[^/]+\/reports$/, allow: ['POST'] },
  { pattern: /^\/api\/v1\/reports\/[^/]+$/, allow: ['PATCH'] },
  { pattern: /^\/api\/v1\/bookings\/[^/]+\/disputes$/, allow: ['POST'] },
  { pattern: /^\/api\/v1\/disputes\/[^/]+$/, allow: ['PATCH'] },
];

// RFC 9110 §9.3.1: Allow is a comma-separated list. One canonical serialiser keeps every 405 in this router
// byte-identical in shape (`GET, PATCH`), and is reused by the server-level guard in server/index.ts.
export function formatMethodAllowList(allow: readonly string[]): string {
  return allow.join(', ');
}

export function legacyRouteAllowedMethods(pathname: string): readonly string[] | null {
  const route = LEGACY_ROUTE_METHODS.find((r) => r.pattern.test(pathname));
  return route ? route.allow : null;
}

export async function handleProductApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: ProductApiContext
): Promise<boolean> {
  const fullUrl = req.url ?? '/';
  const qIndex = fullUrl.indexOf('?');
  const pathname = qIndex >= 0 ? fullUrl.slice(0, qIndex) : fullUrl;
  if (!pathname.startsWith('/api/v1/')) return false;

  const queryStr = qIndex >= 0 ? fullUrl.slice(qIndex + 1) : '';
  const params = new URLSearchParams(queryStr);
  const method = req.method ?? 'GET';

  try {
    // 1. POST /api/v1/auth/login (per-user salted scrypt + audience-isolated product-v1 token)
    if (method === 'POST' && pathname === '/api/v1/auth/login') {
      if (!ctx.productSessionSecret) {
        sendJson(res, 503, { error: 'AUTH_NOT_CONFIGURED' });
        return true;
      }
      const loginOrigin = headerValue(req, 'origin');
      const loginSecFetchSite = headerValue(req, 'sec-fetch-site')?.trim().toLowerCase();
      if (loginOrigin !== undefined || loginSecFetchSite === 'cross-site') {
        const originCheck = validateSameOriginRequest(req, {
          nodeEnv: ctx.nodeEnv,
          allowedOrigins: ctx.allowedOrigins,
        });
        if (!originCheck.ok) {
          sendJson(res, 403, { error: 'ORIGIN_FORBIDDEN', reason: originCheck.reason });
          return true;
        }
      }
      const loginMediaType = (headerValue(req, 'content-type') ?? '')
        .split(';')[0]
        ?.trim()
        .toLowerCase();
      if (loginMediaType !== 'application/json') {
        sendJson(res, 415, { error: 'UNSUPPORTED_MEDIA_TYPE' });
        return true;
      }
      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) {
        sendJson(res, bodyRes.status, { error: bodyRes.error });
        return true;
      }
      const email = typeof bodyRes.value.email === 'string' ? bodyRes.value.email.trim().toLowerCase() : '';
      const password = typeof bodyRes.value.password === 'string' ? bodyRes.value.password : '';
      const requestedRole =
        typeof bodyRes.value.role === 'string' && bodyRes.value.role.trim()
          ? bodyRes.value.role.trim().toUpperCase()
          : '';
      if (!email || !password) {
        sendJson(res, 400, { error: 'EMAIL_AND_PASSWORD_REQUIRED' });
        return true;
      }

      const rate = checkLoginRateLimit(ctx.rateLimitState, getClientRateKey(req, email), Date.now(), {
        maxEntries: ctx.rateLimitMaxEntries,
        globalTimestamps: ctx.globalLoginTimestamps,
        globalMax: ctx.globalLoginRateLimitMax,
      });
      if (!rate.allowed) {
        sendJson(
          res,
          429,
          { error: 'RATE_LIMITED', scope: rate.scope, retryAfterSec: rate.retryAfterSec },
          { 'Retry-After': String(rate.retryAfterSec) }
        );
        return true;
      }

      const rawTenantId =
        typeof bodyRes.value.tenantId === 'string' && bodyRes.value.tenantId.trim()
          ? bodyRes.value.tenantId.trim()
          : '';
      const rawTenantSlug =
        typeof bodyRes.value.tenantSlug === 'string' && bodyRes.value.tenantSlug.trim()
          ? bodyRes.value.tenantSlug.trim().toLowerCase()
          : '';
      let tenantFilter: string | undefined;
      if (rawTenantId) {
        if (!STRICT_UUID_REGEX.test(rawTenantId)) {
          sendJson(res, 400, { error: 'INVALID_TENANT_ID' });
          return true;
        }
        tenantFilter = rawTenantId.toLowerCase();
      } else if (rawTenantSlug && STRICT_UUID_REGEX.test(rawTenantSlug)) {
        tenantFilter = rawTenantSlug;
      }

      const candidates = await ctx.repository.findUsersByEmail(
        email,
        tenantFilter ? { tenantId: tenantFilter } : undefined
      );
      // Fail closed if too many tenant accounts share this email rather than running unbounded scrypt derivations
      if (candidates.length > MAX_LOGIN_CANDIDATES) {
        sendJson(res, 409, {
          error: 'TENANT_SELECTION_REQUIRED',
          reason: 'Multiple active tenant accounts match this email. Please supply tenantId.',
        });
        return true;
      }
      if (activeScryptCount >= MAX_CONCURRENT_SCRYPT) {
        sendJson(res, 429, { error: 'AUTH_BUSY' }, { 'Retry-After': '1' });
        return true;
      }
      // Verify against async scrypt hash even if no account matches to limit timing disclosure without blocking event loop
      const matches: ProductUserRecord[] = [];
      activeScryptCount += 1;
      try {
        if (candidates.length === 0) {
          await verifyPassword(password, `scrypt$${'0'.repeat(32)}$${'0'.repeat(128)}`);
        } else {
          for (const candidate of candidates) {
            const pwOk = await verifyPassword(password, candidate.passwordHash);
            const roleOk = !requestedRole || requestedRole === candidate.role;
            if (pwOk && roleOk && candidate.active) {
              matches.push(candidate);
            }
          }
        }
      } finally {
        activeScryptCount -= 1;
      }
      if (matches.length === 0) {
        sendJson(res, 401, { error: 'INVALID_CREDENTIALS' });
        return true;
      }
      // P1-15: Never silently pick one tenant account when multiple active tenants match
      if (matches.length > 1) {
        sendJson(res, 409, {
          error: 'TENANT_SELECTION_REQUIRED',
          reason: 'Multiple active tenant accounts match these credentials. Please supply tenantId.',
        });
        return true;
      }
      const matched = matches[0];
      if (matched.role === 'ADMIN' && ctx.authorizeAdminLogin && !(await ctx.authorizeAdminLogin(req, matched.tenantId))) {
        sendJson(res, 403, { error: 'IP_RULE_DENIED', code: 'IP_RULE_DENIED' });
        return true;
      }


      const nowMs = ctx.nowMs();
      const iat = Math.floor(nowMs / 1000);
      const exp = iat + SESSION_TTL_SEC;
      const jti = crypto.randomUUID();
      const token = signProductSessionToken(
        {
          sub: matched.id,
          tenantId: matched.tenantId,
          role: matched.role,
          aud: PRODUCT_TOKEN_AUDIENCE,
          typ: PRODUCT_TOKEN_TYPE,
          jti,
          iat,
          exp,
        },
        ctx.productSessionSecret
      );
      const bearerRecord: ProductSessionRecord = {
        tenantId: matched.tenantId,
        jti,
        userId: matched.id,
        tokenHash: hashToken(token),
        audience: PRODUCT_TOKEN_AUDIENCE,
        expiresAt: new Date(exp * 1000).toISOString(),
        revokedAt: null,
        createdAt: new Date(nowMs).toISOString(),
      };

      const issuedCookie = buildNewCookieSession({
        tenantId: matched.tenantId,
        userId: matched.id,
        role: matched.role,
        secret: ctx.productSessionSecret,
        nowMs,
      });
      const priorRawCookie = extractSessionCookieFromRequest(req);
      if (priorRawCookie) {
        const priorDigest = hashCookieSessionToken(priorRawCookie);
        const priorLookup = await ctx.repository.lookupCookieSession(priorDigest);
        if (priorLookup && priorLookup.session.revokedAt === null) {
          await ctx.repository.rotateCookieSession({
            tenantId: priorLookup.session.tenantId,
            oldSessionDigest: priorDigest,
            newRecord: issuedCookie.record,
            bearer: bearerRecord,
            revokedAt: new Date(nowMs).toISOString(),
          });
        } else {
          await ctx.repository.createCookieSession(issuedCookie.record, bearerRecord);
        }
      } else {
        await ctx.repository.createCookieSession(issuedCookie.record, bearerRecord);
      }

      sendJson(
        res,
        200,
        {
          token,
          csrfToken: issuedCookie.csrfToken,
          expiresAt: new Date(exp * 1000).toISOString(),
          idleExpiresAt: issuedCookie.record.idleExpiresAt,
          absoluteExpiresAt: issuedCookie.record.absoluteExpiresAt,
          audience: PRODUCT_TOKEN_AUDIENCE,
          persistenceMode: ctx.repository.persistenceMode,
          user: {
            sub: matched.id,
            tenantId: matched.tenantId,
            role: matched.role,
            displayName: matched.displayName,
            propertyId: matched.propertyId,
          } satisfies PublicProductUser,
        },
        { 'Set-Cookie': issuedCookie.cookieHeader }
      );
      return true;
    }

    // Require valid, non-revoked `aud: 'product-v1'` session token or `__Host-ao_session` cookie
    const auth = await authenticateProductRequest(req, ctx);
    if (!auth.ok) {
      sendJson(res, auth.status, {
        error: auth.error,
        ...(auth.reason ? { reason: auth.reason } : {}),
      });
      return true;
    }
    const { claims, tokenHash } = auth;

    // 2. POST /api/v1/auth/logout (durable session revocation + clear cookie)
    if (method === 'POST' && pathname === '/api/v1/auth/logout') {
      const nowIso = new Date(ctx.nowMs()).toISOString();
      if (auth.authMethod === 'cookie' && auth.cookieSession) {
        await ctx.repository.revokeCookieSession({
          tenantId: claims.tenantId,
          sessionDigest: auth.cookieSession.sessionDigest,
          reason: 'LOGOUT',
          revokedAt: nowIso,
        });
      } else {
        await ctx.repository.revokeSession(claims.tenantId, claims.jti, tokenHash);
        const maybeCookie = extractSessionCookieFromRequest(req);
        if (maybeCookie) {
          const maybeDigest = hashCookieSessionToken(maybeCookie);
          const lookup = await ctx.repository.lookupCookieSession(maybeDigest);
          if (
            lookup &&
            lookup.session.userId === claims.sub &&
            lookup.session.tenantId === claims.tenantId
          ) {
            await ctx.repository.revokeCookieSession({
              tenantId: claims.tenantId,
              sessionDigest: maybeDigest,
              reason: 'LOGOUT',
              revokedAt: nowIso,
            });
          }
        }
      }
      sendJson(
        res,
        200,
        { loggedOut: true, persistenceMode: ctx.repository.persistenceMode },
        { 'Set-Cookie': buildClearSessionCookieHeader() }
      );
      return true;
    }

    // 2b. GET /api/v1/auth/session (current user + session-bound csrfToken)
    if (method === 'GET' && pathname === '/api/v1/auth/session') {
      const profile = await ctx.repository.getUserById(claims.tenantId, claims.sub);
      const csrfToken =
        auth.authMethod === 'cookie' && auth.cookieSession
          ? deriveCsrfToken(auth.cookieSession.sessionDigest, ctx.productSessionSecret)
          : null;
      sendJson(res, 200, {
        authenticated: true,
        authMethod: auth.authMethod,
        csrfToken,
        expiresAt:
          auth.cookieSession?.absoluteExpiresAt ?? new Date(claims.exp * 1000).toISOString(),
        idleExpiresAt: auth.cookieSession?.idleExpiresAt ?? null,
        absoluteExpiresAt: auth.cookieSession?.absoluteExpiresAt ?? null,
        audience: PRODUCT_TOKEN_AUDIENCE,
        persistenceMode: ctx.repository.persistenceMode,
        user: {
          sub: claims.sub,
          tenantId: claims.tenantId,
          role: claims.role,
          displayName: profile?.displayName ?? claims.sub,
          propertyId: profile?.propertyId ?? null,
        } satisfies PublicProductUser,
      });
      return true;
    }

    // 2b-mfa. GET /api/v1/auth/mfa/status (ADMIN or BUYER with strict tenant ownership — zero secrets)
    if (method === 'GET' && pathname === '/api/v1/auth/mfa/status') {
      ensureRole(claims, ['ADMIN', 'BUYER']);
      await assertMfaCallerIdentity(ctx, claims);
      const nowMs = ctx.nowMs();
      const mfaService = getOrInitAdminMfaService(ctx);
      const status = await mfaService.getStatus({
        tenantId: claims.tenantId,
        userId: claims.sub,
        sessionDigest: resolveSessionDigestForMfa(auth),
        nowMs,
      });
      sendJson(res, 200, {
        ...status,
        stepUpEnforced: isAdminMfaStepUpEnforced(ctx),
        authMethod: auth.authMethod,
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 2b-mfa. POST /api/v1/auth/mfa/enroll/start (ADMIN or BUYER with strict tenant ownership)
    if (method === 'POST' && pathname === '/api/v1/auth/mfa/enroll/start') {
      ensureRole(claims, ['ADMIN', 'BUYER']);
      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      const profile = await assertMfaCallerIdentity(ctx, claims, bodyRes.value);
      const headerStepUp = headerValue(req, 'x-mfa-step-up') ?? headerValue(req, 'x-step-up-token');
      const bodyStepUp =
        typeof bodyRes.value.stepUpToken === 'string' ? bodyRes.value.stepUpToken.trim() : undefined;
      const stepUpToken = headerStepUp?.trim() || bodyStepUp || undefined;
      const accountLabel = profile.email ? maskEmail(profile.email) : (profile.displayName ?? claims.sub);
      const mfaService = getOrInitAdminMfaService(ctx);
      const started = await mfaService.beginEnrollment({
        tenantId: claims.tenantId,
        userId: claims.sub,
        issuer: 'AtithiOps',
        accountLabel,
        sessionDigest: resolveSessionDigestForMfa(auth),
        stepUpToken,
        nowMs: ctx.nowMs(),
      });
      sendJson(res, 200, {
        enrollmentToken: started.enrollmentToken,
        provisioningUri: started.provisioningUri,
        secretBase32: started.secretBase32,
        epoch: started.epoch,
        expiresAt: started.expiresAt,
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 2b-mfa. POST /api/v1/auth/mfa/enroll/confirm (ADMIN or BUYER — returns 10 recovery codes ONCE)
    if (method === 'POST' && pathname === '/api/v1/auth/mfa/enroll/confirm') {
      ensureRole(claims, ['ADMIN', 'BUYER']);
      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      await assertMfaCallerIdentity(ctx, claims, bodyRes.value);
      const enrollmentToken =
        typeof bodyRes.value.enrollmentToken === 'string' ? bodyRes.value.enrollmentToken.trim() : '';
      const code = typeof bodyRes.value.code === 'string' ? bodyRes.value.code.trim() : '';
      if (!enrollmentToken || !code) {
        throw new ProductApiError(
          400,
          'INVALID_MFA_PAYLOAD',
          'Fields "enrollmentToken" and "code" are required.'
        );
      }
      const nowMs = ctx.nowMs();
      const mfaService = getOrInitAdminMfaService(ctx);
      const confirmed = await mfaService.confirmEnrollment({
        tenantId: claims.tenantId,
        userId: claims.sub,
        enrollmentToken,
        code,
        sessionDigest: resolveSessionDigestForMfa(auth),
        sessionExpiresAt: resolveSessionExpiresIsoForMfa(auth, nowMs),
        nowMs,
      });
      sendJson(res, 200, {
        enrolled: true,
        enabledAt: confirmed.enabledAt,
        epoch: confirmed.epoch,
        recoveryCodes: confirmed.recoveryCodes,
        sessionState: 'VERIFIED',
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 2b-mfa. POST /api/v1/auth/mfa/verify (ADMIN or BUYER — marks current session VERIFIED)
    if (method === 'POST' && pathname === '/api/v1/auth/mfa/verify') {
      ensureRole(claims, ['ADMIN', 'BUYER']);
      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      await assertMfaCallerIdentity(ctx, claims, bodyRes.value);
      const code = typeof bodyRes.value.code === 'string' ? bodyRes.value.code.trim() : '';
      if (!code) {
        throw new ProductApiError(400, 'INVALID_MFA_PAYLOAD', 'Field "code" is required.');
      }
      const nowMs = ctx.nowMs();
      const mfaService = getOrInitAdminMfaService(ctx);
      const verified = await mfaService.verifyTotp({
        tenantId: claims.tenantId,
        userId: claims.sub,
        code,
        sessionDigest: resolveSessionDigestForMfa(auth),
        sessionExpiresAt: resolveSessionExpiresIsoForMfa(auth, nowMs),
        nowMs,
      });
      sendJson(res, 200, {
        verified: true,
        verifiedAt: verified.verifiedAt,
        epoch: verified.epoch,
        sessionState: 'VERIFIED',
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 2b-mfa. POST /api/v1/auth/mfa/recover (ADMIN or BUYER with strict tenant ownership — marks session RECOVERY)
    if (method === 'POST' && pathname === '/api/v1/auth/mfa/recover') {
      ensureRole(claims, ['ADMIN', 'BUYER']);
      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      await assertMfaCallerIdentity(ctx, claims, bodyRes.value);
      const recoveryCode =
        typeof bodyRes.value.recoveryCode === 'string' ? bodyRes.value.recoveryCode.trim() : '';
      if (!recoveryCode) {
        throw new ProductApiError(
          400,
          'INVALID_MFA_PAYLOAD',
          'Field "recoveryCode" is required.'
        );
      }
      const nowMs = ctx.nowMs();
      const mfaService = getOrInitAdminMfaService(ctx);
      const recovered = await mfaService.redeemRecoveryCode({
        tenantId: claims.tenantId,
        userId: claims.sub,
        rawCode: recoveryCode,
        sessionDigest: resolveSessionDigestForMfa(auth),
        sessionExpiresAt: resolveSessionExpiresIsoForMfa(auth, nowMs),
        nowMs,
      });
      sendJson(res, 200, {
        recovered: true,
        verifiedAt: recovered.verifiedAt,
        remainingCodes: recovered.remainingCodes,
        epoch: recovered.epoch,
        sessionState: 'RECOVERY',
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 2b-mfa. POST /api/v1/auth/mfa/step-up (ADMIN or BUYER — role/action allowlist + tenant-owned target + <=300s single-use grant)
    if (method === 'POST' && pathname === '/api/v1/auth/mfa/step-up') {
      ensureRole(claims, ['ADMIN', 'BUYER']);
      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      const caller = await assertMfaCallerIdentity(ctx, claims, bodyRes.value);
      const rawAction =
        typeof bodyRes.value.action === 'string' ? bodyRes.value.action.trim().toUpperCase() : '';
      if (!ADMIN_MFA_ACTION_REGEX.test(rawAction)) {
        throw new ProductApiError(
          400,
          'INVALID_STEP_UP_ACTION',
          'Field "action" must be a valid uppercase action identifier.'
        );
      }
      const isMfaReset = rawAction === 'MFA_RESET';
      const targetMethod = isMfaReset
        ? 'POST'
        : typeof bodyRes.value.method === 'string'
          ? bodyRes.value.method.trim().toUpperCase()
          : '';
      const targetPath = isMfaReset
        ? MFA_RESET_PATH
        : typeof bodyRes.value.path === 'string'
          ? bodyRes.value.path.trim()
          : '';
      if (!ADMIN_MFA_STEP_UP_METHODS.has(targetMethod) || !targetPath.startsWith('/api/')) {
        throw new ProductApiError(
          400,
          'INVALID_STEP_UP_TARGET',
          'Valid "method" and "/api/..." "path" are required.'
        );
      }
      const { targetId } = await validateStepUpActionAndTarget({
        ctx,
        claims,
        caller,
        action: rawAction,
        targetMethod,
        targetPath,
        rawTargetId: bodyRes.value.targetId,
      });
      const bodyDigest =
        !isMfaReset && typeof bodyRes.value.bodyDigest === 'string' && bodyRes.value.bodyDigest.trim()
          ? bodyRes.value.bodyDigest.trim().toLowerCase()
          : undefined;
      const actionBody = isMfaReset
        ? {}
        : Object.prototype.hasOwnProperty.call(bodyRes.value, 'body')
          ? bodyRes.value.body
          : targetMethod === 'GET'
            ? undefined
            : bodyDigest
              ? undefined
              : {};

      let intentDigest: string;
      try {
        intentDigest = buildStepUpIntentDigest({
          tenantId: claims.tenantId,
          userId: claims.sub,
          action: rawAction,
          method: targetMethod,
          path: targetPath,
          targetId,
          ...(bodyDigest ? { bodyDigest } : {}),
          ...(actionBody !== undefined ? { body: actionBody } : {}),
        });
      } catch {
        throw new ProductApiError(
          400,
          'INVALID_STEP_UP_TARGET',
          'Invalid step-up intent parameters or bodyDigest mismatch.'
        );
      }

      const mfaService = getOrInitAdminMfaService(ctx);
      const issued = await mfaService.issueActionStepUp({
        tenantId: claims.tenantId,
        userId: claims.sub,
        sessionDigest: resolveSessionDigestForMfa(auth),
        intentDigest,
        allowRecovery: isMfaReset,
        nowMs: ctx.nowMs(),
      });
      sendJson(res, 200, {
        stepUpToken: issued.stepUpToken,
        action: rawAction,
        method: targetMethod,
        path: targetPath,
        targetId,
        expiresAt: issued.expiresAt,
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 2c. GET /api/v1/auth/sessions (active cookie sessions — own-only for non-ADMIN, tenant-scoped for ADMIN)
    if (method === 'GET' && pathname === '/api/v1/auth/sessions') {
      const rawScope = params.get('scope')?.trim().toLowerCase() ?? '';
      if (rawScope && rawScope !== 'self' && rawScope !== 'tenant') {
        sendJson(res, 400, { error: 'INVALID_SCOPE' });
        return true;
      }
      const effectiveScope: 'self' | 'tenant' =
        claims.role === 'ADMIN' && rawScope !== 'self' ? 'tenant' : 'self';
      const nowIso = new Date(ctx.nowMs()).toISOString();
      const currentCookieDigest =
        auth.authMethod === 'cookie' && auth.cookieSession
          ? auth.cookieSession.sessionDigest
          : null;
      const sessions = await ctx.repository.listActiveCookieSessions({
        tenantId: claims.tenantId,
        ...(effectiveScope === 'self' ? { userId: claims.sub } : {}),
        nowIso,
        currentSessionDigest: currentCookieDigest,
      });
      sendJson(res, 200, {
        scope: effectiveScope,
        sessions,
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 2d. POST /api/v1/auth/sessions/revoke-others (revoke all OTHER active cookie sessions for caller)
    if (method === 'POST' && pathname === '/api/v1/auth/sessions/revoke-others') {
      const nowIso = new Date(ctx.nowMs()).toISOString();
      const keepSessionDigest =
        auth.authMethod === 'cookie' && auth.cookieSession
          ? auth.cookieSession.sessionDigest
          : null;
      const revokedCount = await ctx.repository.revokeOtherCookieSessions({
        tenantId: claims.tenantId,
        userId: claims.sub,
        keepSessionDigest,
        nowIso,
      });
      sendJson(res, 200, {
        revokedCount,
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 2e. POST /api/v1/auth/sessions/:sessionRef/revoke (selective session revoke — CSRF + Origin enforced on cookie auth)
    const sessionRevokeMatch = pathname.match(/^\/api\/v1\/auth\/sessions\/([^/]+)\/revoke$/);
    if (method === 'POST' && sessionRevokeMatch) {
      let decodedRef = '';
      try {
        decodedRef = decodeURIComponent(sessionRevokeMatch[1]).trim().toLowerCase();
      } catch {
        sendJson(res, 400, { error: 'INVALID_SESSION_REF' });
        return true;
      }
      if (!SESSION_REF_REGEX.test(decodedRef)) {
        sendJson(res, 400, { error: 'INVALID_SESSION_REF' });
        return true;
      }
      const nowIso = new Date(ctx.nowMs()).toISOString();
      const outcome = await ctx.repository.revokeCookieSessionByRef({
        tenantId: claims.tenantId,
        actorUserId: claims.sub,
        actorRole: claims.role,
        sessionRef: decodedRef,
        nowIso,
      });
      if (outcome.status === 'NOT_FOUND') {
        sendJson(res, 404, { error: 'SESSION_NOT_FOUND' });
        return true;
      }
      if (outcome.status === 'FORBIDDEN') {
        sendJson(res, 403, { error: 'FORBIDDEN' });
        return true;
      }
      const currentCookieDigest =
        auth.authMethod === 'cookie' && auth.cookieSession
          ? auth.cookieSession.sessionDigest.toLowerCase()
          : null;
      const currentSessionRevoked = Boolean(
        currentCookieDigest && currentCookieDigest === outcome.targetDigest.toLowerCase()
      );
      sendJson(
        res,
        200,
        {
          revoked: true,
          currentSessionRevoked,
          sessionRef: decodedRef,
          persistenceMode: ctx.repository.persistenceMode,
        },
        currentSessionRevoked ? { 'Set-Cookie': buildClearSessionCookieHeader() } : undefined
      );
      return true;
    }

    // 2f. GET /api/v1/admin/users (ADMIN role only — masked user directory)
    if (method === 'GET' && pathname === '/api/v1/admin/users') {
      ensureRole(claims, ['ADMIN']);
      const rawRole = params.get('role')?.trim().toUpperCase() ?? 'ALL';
      if (!adminUsersRoleSchema.safeParse(rawRole).success) {
        sendJson(res, 400, { error: 'INVALID_ROLE' });
        return true;
      }
      const rawActive = params.get('active')?.trim().toLowerCase() ?? 'all';
      if (!adminUsersActiveSchema.safeParse(rawActive).success) {
        sendJson(res, 400, { error: 'INVALID_ACTIVE_FILTER' });
        return true;
      }
      const rawLimit = Number.parseInt(params.get('limit') ?? '25', 10);
      const safeLimit =
        Number.isSafeInteger(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 100) : 25;
      const q = params.get('q')?.trim() ?? '';
      const cursor = params.get('cursor')?.trim() || null;

      const result = await ctx.repository.listTenantUsers({
        tenantId: claims.tenantId,
        role: rawRole as ProductRole | 'ALL',
        active: rawActive as 'all' | 'true' | 'false',
        q,
        limit: safeLimit,
        cursor,
      });

      sendJson(res, 200, {
        items: result.items,
        nextCursor: result.nextCursor,
        total: result.total,
        countsByRole: result.countsByRole,
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 2g. POST /api/v1/admin/users/:userId/status (ADMIN ONLY — audited suspend/reactivate, CSRF + Origin enforced)
    const adminUserStatusMatch = pathname.match(/^\/api\/v1\/admin\/users\/([^/]+)\/status$/);
    if (method === 'POST' && adminUserStatusMatch) {
      ensureRole(claims, ['ADMIN']);
      const targetUserId = safeDecodePathParam(adminUserStatusMatch[1]);
      if (!targetUserId) throw new ProductApiError(400, 'MALFORMED_ID');
      if (!STRICT_UUID_REGEX.test(targetUserId)) {
        throw new ProductApiError(404, 'USER_NOT_FOUND');
      }
      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      const { active, reason: rawReason } = bodyRes.value;
      if (typeof active !== 'boolean') {
        throw new ProductApiError(400, 'INVALID_STATUS_PAYLOAD', 'Field "active" must be a boolean.');
      }
      const reason = assertSafeAuditReason(rawReason);

      if (isAdminMfaStepUpEnforced(ctx)) {
        const stepUpToken = (
          headerValue(req, 'x-mfa-step-up') ??
          headerValue(req, 'x-step-up-token') ??
          ''
        ).trim();
        if (!stepUpToken) {
          throw new AdminMfaError(
            'MFA_STEP_UP_REQUIRED',
            403,
            'Action-bound MFA step-up grant is required for this admin mutation.'
          );
        }
        const mfaService = getOrInitAdminMfaService(ctx);
        const intentDigest = buildStepUpIntentDigest({
          tenantId: claims.tenantId,
          userId: claims.sub,
          action: 'ADMIN_USER_STATUS',
          method: 'POST',
          path: pathname,
          targetId: targetUserId.toLowerCase(),
          body: bodyRes.value,
        });
        await mfaService.consumeActionStepUp({
          tenantId: claims.tenantId,
          userId: claims.sub,
          sessionDigest: resolveSessionDigestForMfa(auth),
          intentDigest,
          stepUpToken,
          nowMs: ctx.nowMs(),
        });
      }

      const result = await ctx.repository.updateAdminUserStatus({
        tenantId: claims.tenantId,
        actorUserId: claims.sub,
        targetUserId: targetUserId.toLowerCase(),
        active,
        reason,
        nowIso: new Date(ctx.nowMs()).toISOString(),
      });

      sendJson(res, 200, {
        user: result.user,
        revokedCookieSessions: result.revokedCookieSessions,
        revokedBearerSessions: result.revokedBearerSessions,
        auditEventId: result.auditEvent.id,
        auditAction: result.auditEvent.action,
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 2h. POST /api/v1/admin/users/:userId/role (ADMIN ONLY — audited role change, CSRF + Origin enforced)
    const adminUserRoleMatch = pathname.match(/^\/api\/v1\/admin\/users\/([^/]+)\/role$/);
    if (method === 'POST' && adminUserRoleMatch) {
      ensureRole(claims, ['ADMIN']);
      const targetUserId = safeDecodePathParam(adminUserRoleMatch[1]);
      if (!targetUserId) throw new ProductApiError(400, 'MALFORMED_ID');
      if (!STRICT_UUID_REGEX.test(targetUserId)) {
        throw new ProductApiError(404, 'USER_NOT_FOUND');
      }
      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      const { role: rawRole, reason: rawReason } = bodyRes.value;
      if (typeof rawRole !== 'string' || !VALID_PRODUCT_ROLES.has(rawRole)) {
        throw new ProductApiError(
          400,
          'INVALID_ROLE',
          'Field "role" must be one of BUYER, AGENCY, WORKER, or ADMIN.'
        );
      }
      const reason = assertSafeAuditReason(rawReason);

      if (isAdminMfaStepUpEnforced(ctx)) {
        const stepUpToken = (
          headerValue(req, 'x-mfa-step-up') ??
          headerValue(req, 'x-step-up-token') ??
          ''
        ).trim();
        if (!stepUpToken) {
          throw new AdminMfaError(
            'MFA_STEP_UP_REQUIRED',
            403,
            'Action-bound MFA step-up grant is required for this admin mutation.'
          );
        }
        const mfaService = getOrInitAdminMfaService(ctx);
        const intentDigest = buildStepUpIntentDigest({
          tenantId: claims.tenantId,
          userId: claims.sub,
          action: 'ADMIN_USER_ROLE',
          method: 'POST',
          path: pathname,
          targetId: targetUserId.toLowerCase(),
          body: bodyRes.value,
        });
        await mfaService.consumeActionStepUp({
          tenantId: claims.tenantId,
          userId: claims.sub,
          sessionDigest: resolveSessionDigestForMfa(auth),
          intentDigest,
          stepUpToken,
          nowMs: ctx.nowMs(),
        });
      }

      const result = await ctx.repository.updateAdminUserRole({
        tenantId: claims.tenantId,
        actorUserId: claims.sub,
        targetUserId: targetUserId.toLowerCase(),
        role: rawRole as ProductRole,
        reason,
        nowIso: new Date(ctx.nowMs()).toISOString(),
      });

      sendJson(res, 200, {
        user: result.user,
        revokedCookieSessions: result.revokedCookieSessions,
        revokedBearerSessions: result.revokedBearerSessions,
        auditEventId: result.auditEvent.id,
        auditAction: result.auditEvent.action,
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 3. GET /api/v1/me
    if (method === 'GET' && pathname === '/api/v1/me') {
      const profile = await ctx.repository.getUserById(claims.tenantId, claims.sub);
      sendJson(res, 200, {
        sub: claims.sub,
        tenantId: claims.tenantId,
        role: claims.role,
        displayName: profile?.displayName ?? claims.sub,
        propertyId: profile?.propertyId ?? null,
        audience: PRODUCT_TOKEN_AUDIENCE,
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // Helper: read tenant roster (non-route helper kept minimal)
    if (method === 'GET' && pathname === '/api/v1/bookings') {
      // 4. GET /api/v1/bookings (object-level scoped for BUYER, AGENCY, and WORKER; cursor paginated)
      const listQuery = bookingsListQuerySchema.safeParse({ limit: params.get('limit') ?? undefined });
      const rawLimit = listQuery.success && listQuery.data.limit !== undefined ? listQuery.data.limit : 20;
      const limit = Math.min(rawLimit, 50);
      const cursor = params.get('cursor')?.trim() || undefined;
      const page = await ctx.repository.listBookings(claims.tenantId, claims, { cursor, limit });
      const workers =
        claims.role === 'AGENCY' || claims.role === 'ADMIN'
          ? await ctx.repository.listWorkers(claims.tenantId)
          : [];
      sendJson(res, 200, {
        items: page.items,
        nextCursor: page.nextCursor,
        total: page.total,
        ...(workers.length > 0 ? { availableWorkers: workers.map((w) => ({ id: w.id, displayName: w.displayName })) } : {}),
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 5. POST /api/v1/bookings
    if (method === 'POST' && pathname === '/api/v1/bookings') {
      ensureRole(claims, ['BUYER', 'ADMIN']);
      const idempotencyKey = (headerValue(req, 'idempotency-key') ?? '').trim();
      if (!idempotencyKey || idempotencyKey.length > 128) {
        throw new ProductApiError(400, 'IDEMPOTENCY_KEY_REQUIRED');
      }
      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);

      const title = typeof bodyRes.value.title === 'string' ? bodyRes.value.title.trim() : '';
      const roleCode = typeof bodyRes.value.roleCode === 'string' ? bodyRes.value.roleCode.trim().toUpperCase() : '';
      const headcount = bodyRes.value.headcount;
      const startsAt = parseIsoTimestamp(bodyRes.value.startsAt);
      const endsAt = parseIsoTimestamp(bodyRes.value.endsAt);
      const profile = await ctx.repository.getUserById(claims.tenantId, claims.sub);
      if (!profile || !profile.active) {
        throw new ProductApiError(403, 'FORBIDDEN');
      }
      const suppliedPropertyId =
        typeof bodyRes.value.propertyId === 'string' && bodyRes.value.propertyId.trim()
          ? bodyRes.value.propertyId.trim()
          : null;
      if (suppliedPropertyId !== null && !STRICT_UUID_REGEX.test(suppliedPropertyId)) {
        throw new ProductApiError(400, 'INVALID_BOOKING_PAYLOAD');
      }
      if (claims.role === 'BUYER') {
        if (!profile.propertyId) {
          throw new ProductApiError(403, 'FORBIDDEN', 'Buyer account is not bound to an authorized property.');
        }
        if (
          suppliedPropertyId !== null &&
          suppliedPropertyId.toLowerCase() !== profile.propertyId.toLowerCase()
        ) {
          throw new ProductApiError(403, 'FORBIDDEN', 'Buyer cannot create a booking for a foreign property.');
        }
      }
      const rawPropertyId =
        claims.role === 'BUYER'
          ? (profile.propertyId as string)
          : (suppliedPropertyId ?? profile.propertyId ?? DEV_PROPERTY_A);
      const payloadParsed = bookingCreatePayloadSchema.safeParse({
        title,
        roleCode,
        headcount,
        startsAt,
        endsAt,
        propertyId: rawPropertyId,
      });
      if (!payloadParsed.success || !startsAt || !endsAt || typeof headcount !== 'number') {
        throw new ProductApiError(400, 'INVALID_BOOKING_PAYLOAD');
      }

      const requestFingerprint = crypto
        .createHash('sha256')
        .update(JSON.stringify({ title, roleCode, headcount, startsAt, endsAt, propertyId: rawPropertyId.toLowerCase() }))
        .digest('hex');

      const booking: ProductBooking = {
        id: crypto.randomUUID(),
        tenantId: claims.tenantId,
        buyerUserId: claims.sub,
        agencyTenantId: claims.tenantId,
        propertyId: rawPropertyId.toLowerCase(),
        title,
        roleCode,
        headcount,
        startsAt,
        endsAt,
        status: 'OPEN',
        rowVersion: 1,
        createdAt: new Date().toISOString(),
      };
      const result = await ctx.repository.createBooking({
        tenantId: claims.tenantId,
        actorId: claims.sub,
        actorRole: claims.role,
        idempotencyKey,
        requestFingerprint,
        booking,
      });
      sendJson(res, result.status, result.body);
      return true;
    }

    // Match /api/v1/bookings/:id
    const bookingMatch = pathname.match(/^\/api\/v1\/bookings\/([^/]+)$/);
    if (bookingMatch) {
      const bookingId = safeDecodePathParam(bookingMatch[1]);
      if (!bookingId) throw new ProductApiError(400, 'MALFORMED_ID');
      if (!STRICT_UUID_REGEX.test(bookingId)) throw new ProductApiError(404, 'NOT_FOUND');

      // 6. GET /api/v1/bookings/:id (P1-01 object-level authz for BUYER, AGENCY, and WORKER)
      if (method === 'GET') {
        const booking = await ctx.repository.getBooking(claims.tenantId, bookingId.toLowerCase());
        if (!booking) throw new ProductApiError(404, 'NOT_FOUND');
        if (claims.role === 'WORKER') {
          const assigned = await ctx.repository.isWorkerAssignedToBooking(claims.tenantId, booking.id, claims.sub);
          if (!assigned) throw new ProductApiError(403, 'FORBIDDEN');
        } else if (claims.role === 'BUYER') {
          const buyerUser = await ctx.repository.getUserById(claims.tenantId, claims.sub);
          if (!buyerUser || !buyerUser.active || !isBuyerAuthorizedForBooking(booking, buyerUser)) {
            throw new ProductApiError(403, 'FORBIDDEN');
          }
        }
        const allAssignments = await ctx.repository.listAssignmentsByBooking(claims.tenantId, booking.id);
        if (claims.role === 'AGENCY') {
          const agencyTenantMatches =
            booking.agencyTenantId !== null &&
            booking.agencyTenantId.toLowerCase() === claims.tenantId.toLowerCase();
          const activeAssignments = allAssignments.filter(
            (a) => a.status !== 'REPLACED' && a.status !== 'DECLINED'
          );
          const ownsActive = activeAssignments.some(
            (a) => a.workerAgencyId?.toLowerCase() === claims.sub.toLowerCase()
          );
          const openForAllocation =
            activeAssignments.length === 0 && AGENCY_OPEN_ALLOCATION_STATUSES.has(booking.status);
          if (!agencyTenantMatches || !(openForAllocation || ownsActive)) {
            throw new ProductApiError(403, 'FORBIDDEN');
          }
        }
        const [reports, disputes] = await Promise.all([
          ctx.repository.listReportsByBooking(claims.tenantId, booking.id),
          ctx.repository.listDisputesByBooking(claims.tenantId, booking.id),
        ]);
        const visibleAssignments =
          claims.role === 'WORKER'
            ? allAssignments.filter((a) => a.workerUserId === claims.sub)
            : allAssignments;
        sendJson(res, 200, {
          booking,
          assignments: visibleAssignments,
          reports: claims.role === 'WORKER' ? [] : reports,
          disputes:
            claims.role === 'WORKER'
              ? disputes.filter((d) => d.openedBy === claims.sub)
              : disputes,
          persistenceMode: ctx.repository.persistenceMode,
        });
        return true;
      }

      // 7. PATCH /api/v1/bookings/:id (P1-02 body parsed before mutation + CAS row_version)
      if (method === 'PATCH') {
        ensureRole(claims, ['BUYER', 'ADMIN']);
        const bodyRes = await readJsonObject(req);
        if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
        const nextStatus =
          typeof bodyRes.value.status === 'string'
            ? (bodyRes.value.status.trim().toUpperCase() as BookingStatus)
            : undefined;
        const versionRes = parseRequiredVersion(bodyRes.value.expectedVersion);
        if (!versionRes.ok) throw new ProductApiError(400, versionRes.error);
        if (!nextStatus || !(nextStatus in ALLOWED_BOOKING_TRANSITIONS)) {
          throw new ProductApiError(400, 'INVALID_BOOKING_STATUS');
        }
        const updated = await ctx.repository.transitionBookingStatus({
          tenantId: claims.tenantId,
          bookingId: bookingId.toLowerCase(),
          actorId: claims.sub,
          actorRole: claims.role,
          nextStatus,
          expectedVersion: versionRes.version,
        });
        sendJson(res, 200, { booking: updated, persistenceMode: ctx.repository.persistenceMode });
        return true;
      }
    }

    // 8. PUT /api/v1/bookings/:id/assignments (P1-03 non-destructive roster)
    const bookingAssignmentsMatch = pathname.match(/^\/api\/v1\/bookings\/([^/]+)\/assignments$/);
    if (bookingAssignmentsMatch && method === 'PUT') {
      ensureRole(claims, ['AGENCY', 'ADMIN']);
      const bookingId = safeDecodePathParam(bookingAssignmentsMatch[1]);
      if (!bookingId) throw new ProductApiError(400, 'MALFORMED_ID');
      if (!STRICT_UUID_REGEX.test(bookingId)) throw new ProductApiError(404, 'NOT_FOUND');

      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      const versionRes = parseRequiredVersion(bodyRes.value.expectedVersion);
      if (!versionRes.ok) throw new ProductApiError(400, versionRes.error);

      const rawList = bodyRes.value.assignments;
      if (!Array.isArray(rawList) || rawList.length === 0) {
        throw new ProductApiError(400, 'INVALID_ASSIGNMENTS_ROSTER');
      }
      const seats: Array<{ seatNo: number; workerId: string }> = [];
      for (let i = 0; i < rawList.length; i += 1) {
        const row = rawList[i];
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
          throw new ProductApiError(400, 'INVALID_ASSIGNMENT_ROW');
        }
        const r = row as Record<string, unknown>;
        const workerId = typeof r.workerId === 'string' ? r.workerId.trim() : '';
        if (!STRICT_UUID_REGEX.test(workerId)) {
          throw new ProductApiError(400, 'INVALID_WORKER_ID');
        }
        const seatNo = r.seatNo === undefined ? i + 1 : r.seatNo;
        if (typeof seatNo !== 'number' || !Number.isSafeInteger(seatNo) || seatNo < 1) {
          throw new ProductApiError(400, 'INVALID_SEAT_NO');
        }
        seats.push({ seatNo, workerId: workerId.toLowerCase() });
      }
      const result = await ctx.repository.replaceBookingAssignmentsAtomic({
        tenantId: claims.tenantId,
        bookingId: bookingId.toLowerCase(),
        actorId: claims.sub,
        actorRole: claims.role,
        expectedVersion: versionRes.version,
        seats,
      });
      sendJson(res, 200, { ...result, persistenceMode: ctx.repository.persistenceMode });
      return true;
    }

    // 9. PATCH /api/v1/assignments/:id
    const assignmentMatch = pathname.match(/^\/api\/v1\/assignments\/([^/]+)$/);
    if (assignmentMatch && method === 'PATCH') {
      ensureRole(claims, ['WORKER', 'AGENCY', 'ADMIN']);
      const assignmentId = safeDecodePathParam(assignmentMatch[1]);
      if (!assignmentId) throw new ProductApiError(400, 'MALFORMED_ID');
      if (!STRICT_UUID_REGEX.test(assignmentId)) throw new ProductApiError(404, 'NOT_FOUND');

      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      const versionRes = parseRequiredVersion(bodyRes.value.expectedVersion);
      if (!versionRes.ok) throw new ProductApiError(400, versionRes.error);
      const status = typeof bodyRes.value.status === 'string' ? bodyRes.value.status.trim().toUpperCase() : '';
      if (status !== 'ACCEPTED' && status !== 'DECLINED' && status !== 'REPLACED') {
        throw new ProductApiError(400, 'INVALID_ASSIGNMENT_STATUS');
      }
      const updated = await ctx.repository.updateAssignmentStatus({
        tenantId: claims.tenantId,
        assignmentId: assignmentId.toLowerCase(),
        actor: claims,
        nextStatus: status,
        expectedVersion: versionRes.version,
      });
      sendJson(res, 200, { assignment: updated, persistenceMode: ctx.repository.persistenceMode });
      return true;
    }

    // 10. POST /api/v1/assignments/:id/gate-token (P1-05 purpose-bound QR)
    const gateTokenMatch = pathname.match(/^\/api\/v1\/assignments\/([^/]+)\/gate-token$/);
    if (gateTokenMatch && method === 'POST') {
      ensureRole(claims, ['BUYER', 'AGENCY', 'ADMIN']);
      if (!ctx.qrSigningSecret) throw new ProductApiError(503, 'QR_SIGNING_NOT_CONFIGURED');
      const assignmentId = safeDecodePathParam(gateTokenMatch[1]);
      if (!assignmentId) throw new ProductApiError(400, 'MALFORMED_ID');
      if (!STRICT_UUID_REGEX.test(assignmentId)) throw new ProductApiError(404, 'NOT_FOUND');

      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      const purposeRaw =
        typeof bodyRes.value.purpose === 'string' ? bodyRes.value.purpose.trim().toUpperCase() : 'CHECK_IN';
      if (purposeRaw !== 'CHECK_IN' && purposeRaw !== 'CHECK_OUT') {
        throw new ProductApiError(400, 'INVALID_QR_PURPOSE');
      }
      let ttlMs = DEFAULT_QR_TTL_MS;
      if (bodyRes.value.ttlMs !== undefined) {
        if (
          typeof bodyRes.value.ttlMs !== 'number' ||
          !Number.isSafeInteger(bodyRes.value.ttlMs) ||
          bodyRes.value.ttlMs <= 0 ||
          bodyRes.value.ttlMs > MAX_QR_TTL_MS
        ) {
          throw new ProductApiError(400, 'INVALID_TTL');
        }
        ttlMs = bodyRes.value.ttlMs;
      }

      const assignment = await ctx.repository.getAssignment(claims.tenantId, assignmentId.toLowerCase());
      if (!assignment) throw new ProductApiError(404, 'NOT_FOUND');
      if (
        claims.role === 'AGENCY' &&
        (!assignment.workerAgencyId || assignment.workerAgencyId.toLowerCase() !== claims.sub.toLowerCase())
      ) {
        throw new ProductApiError(
          403,
          'FORBIDDEN',
          'Agency may only issue gate tokens for workers owned by its own agency.'
        );
      }
      const booking = await ctx.repository.getBooking(claims.tenantId, assignment.bookingId);
      if (!booking) throw new ProductApiError(404, 'NOT_FOUND');
      if (claims.role === 'BUYER') {
        const buyerUser = await ctx.repository.getUserById(claims.tenantId, claims.sub);
        if (
          !buyerUser ||
          !buyerUser.active ||
          !buyerUser.propertyId ||
          buyerUser.propertyId.toLowerCase() !== booking.propertyId.toLowerCase()
        ) {
          throw new ProductApiError(
            403,
            'PROPERTY_FORBIDDEN',
            'Buyer may only issue gate tokens for bookings at its own assigned property.'
          );
        }
      }

      const nowMs = Date.now();
      const jti = crypto.randomUUID();
      const expiresAtMs = nowMs + ttlMs;
      const token = mintBoundGateQrToken({
        tenantId: claims.tenantId,
        venueId: booking.propertyId,
        assignmentId: assignment.id,
        jti,
        nowMs,
        secret: ctx.qrSigningSecret,
        ttlMs,
      });
      await ctx.repository.createQrGrant(
        {
          tenantId: claims.tenantId,
          jti,
          assignmentId: assignment.id,
          purpose: purposeRaw,
          expiresAt: new Date(expiresAtMs).toISOString(),
          consumedAt: null,
          createdBy: claims.sub,
        },
        claims.sub
      );
      sendJson(res, 200, {
        token,
        jti,
        purpose: purposeRaw,
        expiresAtMs,
        tenantId: claims.tenantId,
        propertyId: booking.propertyId,
        assignmentId: assignment.id,
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 11. POST /api/v1/assignments/:id/clock (P1-05 strict CHECK_IN -> CHECK_OUT sequence)
    const clockMatch = pathname.match(/^\/api\/v1\/assignments\/([^/]+)\/clock$/);
    if (clockMatch && method === 'POST') {
      ensureRole(claims, ['AGENCY', 'WORKER', 'ADMIN']);
      if (!ctx.qrSigningSecret) throw new ProductApiError(503, 'QR_SIGNING_NOT_CONFIGURED');
      const assignmentId = safeDecodePathParam(clockMatch[1]);
      if (!assignmentId) throw new ProductApiError(400, 'MALFORMED_ID');
      if (!STRICT_UUID_REGEX.test(assignmentId)) throw new ProductApiError(404, 'NOT_FOUND');

      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      const clockAction = clockActionSchema.safeParse(
        typeof bodyRes.value.action === 'string' ? bodyRes.value.action.trim().toUpperCase() : 'CHECK_IN'
      );
      if (!clockAction.success) {
        throw new ProductApiError(400, 'INVALID_CLOCK_ACTION');
      }
      const actionRaw = clockAction.data;
      const clockToken = clockTokenSchema.safeParse(
        typeof bodyRes.value.token === 'string' ? bodyRes.value.token.trim() : ''
      );
      if (!clockToken.success) {
        throw new ProductApiError(400, 'INVALID_QR_TOKEN');
      }
      const token = clockToken.data;

      const assignment = await ctx.repository.getAssignment(claims.tenantId, assignmentId.toLowerCase());
      if (!assignment) throw new ProductApiError(404, 'NOT_FOUND');
      const booking = await ctx.repository.getBooking(claims.tenantId, assignment.bookingId);
      if (!booking) throw new ProductApiError(404, 'NOT_FOUND');

      const nowMs = Date.now();
      const verified = verifyBoundGateQrToken({
        token,
        expectedTenantId: claims.tenantId,
        expectedVenueId: booking.propertyId,
        expectedAssignmentId: assignment.id,
        nowMs,
        secret: ctx.qrSigningSecret,
      });
      if (!verified.valid || !verified.jti) {
        throw new ProductApiError(401, 'INVALID_QR_TOKEN', verified.reason ?? 'Invalid QR token.');
      }

      const result = await ctx.repository.consumeQrGrantAndClock({
        tenantId: claims.tenantId,
        assignmentId: assignment.id,
        jti: verified.jti.toLowerCase(),
        purpose: actionRaw,
        actor: claims,
        nowIso: new Date(nowMs).toISOString(),
      });
      sendJson(res, 200, {
        clocked: true,
        action: actionRaw,
        jti: verified.jti.toLowerCase(),
        event: result.event,
        assignment: result.assignment,
        booking: result.booking,
        persistenceMode: ctx.repository.persistenceMode,
      });
      return true;
    }

    // 12. POST /api/v1/bookings/:id/reports (P1-06 server-computed verifiedHeadcount)
    const bookingReportsMatch = pathname.match(/^\/api\/v1\/bookings\/([^/]+)\/reports$/);
    if (bookingReportsMatch && method === 'POST') {
      ensureRole(claims, ['AGENCY', 'ADMIN']);
      const bookingId = safeDecodePathParam(bookingReportsMatch[1]);
      if (!bookingId) throw new ProductApiError(400, 'MALFORMED_ID');
      if (!STRICT_UUID_REGEX.test(bookingId)) throw new ProductApiError(404, 'NOT_FOUND');

      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      const notes =
        typeof bodyRes.value.notes === 'string'
          ? bodyRes.value.notes.trim()
          : typeof bodyRes.value.summary === 'string'
            ? bodyRes.value.summary.trim()
            : '';
      if (!notes || notes.length > 2000) {
        throw new ProductApiError(400, 'INVALID_REPORT_PAYLOAD');
      }
      const result = await ctx.repository.submitReportRevision({
        tenantId: claims.tenantId,
        bookingId: bookingId.toLowerCase(),
        actorId: claims.sub,
        notes,
      });
      sendJson(res, 201, { ...result, persistenceMode: ctx.repository.persistenceMode });
      return true;
    }

    // 13. PATCH /api/v1/reports/:id (P1-06 no self-approval + immutable once APPROVED)
    const reportMatch = pathname.match(/^\/api\/v1\/reports\/([^/]+)$/);
    if (reportMatch && method === 'PATCH') {
      ensureRole(claims, ['BUYER', 'ADMIN']);
      const reportId = safeDecodePathParam(reportMatch[1]);
      if (!reportId) throw new ProductApiError(400, 'MALFORMED_ID');
      if (!STRICT_UUID_REGEX.test(reportId)) throw new ProductApiError(404, 'NOT_FOUND');

      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      const status = typeof bodyRes.value.status === 'string' ? bodyRes.value.status.trim().toUpperCase() : '';
      if (status !== 'APPROVED' && status !== 'REVISION_REQUESTED') {
        throw new ProductApiError(400, 'INVALID_REPORT_STATUS');
      }
      const notes =
        typeof bodyRes.value.notes === 'string'
          ? bodyRes.value.notes.trim().slice(0, 1000)
          : typeof bodyRes.value.note === 'string'
            ? bodyRes.value.note.trim().slice(0, 1000)
            : undefined;
      const result = await ctx.repository.reviewReportRevision({
        tenantId: claims.tenantId,
        reportId: reportId.toLowerCase(),
        actorId: claims.sub,
        nextStatus: status,
        notes,
      });
      sendJson(res, 200, { ...result, persistenceMode: ctx.repository.persistenceMode });
      return true;
    }

    // 14. POST /api/v1/bookings/:id/disputes (P1-07 participants only)
    const bookingDisputesMatch = pathname.match(/^\/api\/v1\/bookings\/([^/]+)\/disputes$/);
    if (bookingDisputesMatch && method === 'POST') {
      ensureRole(claims, ['BUYER', 'AGENCY', 'WORKER', 'ADMIN']);
      const bookingId = safeDecodePathParam(bookingDisputesMatch[1]);
      if (!bookingId) throw new ProductApiError(400, 'MALFORMED_ID');
      if (!STRICT_UUID_REGEX.test(bookingId)) throw new ProductApiError(404, 'NOT_FOUND');

      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      const evidenceNote =
        typeof bodyRes.value.evidenceNote === 'string' ? bodyRes.value.evidenceNote.trim() : '';
      if (!evidenceNote || evidenceNote.length > 2000) {
        throw new ProductApiError(400, 'INVALID_DISPUTE_PAYLOAD');
      }
      const dispute = await ctx.repository.openDispute({
        tenantId: claims.tenantId,
        bookingId: bookingId.toLowerCase(),
        actor: claims,
        evidenceNote,
      });
      sendJson(res, 201, { dispute, persistenceMode: ctx.repository.persistenceMode });
      return true;
    }

    // 15. PATCH /api/v1/disputes/:id (P1-07 no self-resolution + CAS row_version)
    const disputeMatch = pathname.match(/^\/api\/v1\/disputes\/([^/]+)$/);
    if (disputeMatch && method === 'PATCH') {
      ensureRole(claims, ['ADMIN']);
      const disputeId = safeDecodePathParam(disputeMatch[1]);
      if (!disputeId) throw new ProductApiError(400, 'MALFORMED_ID');
      if (!STRICT_UUID_REGEX.test(disputeId)) throw new ProductApiError(404, 'NOT_FOUND');

      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) throw new ProductApiError(bodyRes.status, bodyRes.error);
      const versionRes = parseRequiredVersion(bodyRes.value.expectedVersion);
      if (!versionRes.ok) throw new ProductApiError(400, versionRes.error);
      const status =
        typeof bodyRes.value.status === 'string'
          ? (bodyRes.value.status.trim().toUpperCase() as DisputeStatus)
          : undefined;
      if (!status || !(status in ALLOWED_DISPUTE_TRANSITIONS)) {
        throw new ProductApiError(400, 'INVALID_DISPUTE_STATUS');
      }
      const resolutionNote =
        typeof bodyRes.value.resolutionNote === 'string'
          ? bodyRes.value.resolutionNote.trim().slice(0, 2000)
          : undefined;
      const dispute = await ctx.repository.updateDispute({
        tenantId: claims.tenantId,
        disputeId: disputeId.toLowerCase(),
        actorId: claims.sub,
        nextStatus: status,
        resolutionNote,
        expectedVersion: versionRes.version,
      });
      sendJson(res, 200, { dispute, persistenceMode: ctx.repository.persistenceMode });
      return true;
    }

    // Wrong method on a known legacy route: real 405 with an RFC 9110 Allow header. HEAD keeps the existing 404 behavior (no new 405).
    const allowedHere = legacyRouteAllowedMethods(pathname);
    if (allowedHere && method !== 'HEAD' && !allowedHere.includes(method)) {
      sendMethodNotAllowed(res, allowedHere);
      return true;
    }

    sendJson(res, 404, { error: 'NOT_FOUND', path: pathname });
    return true;
  } catch (err) {
    if (err instanceof ProductApiError) {
      sendJson(res, err.status, {
        error: err.code,
        reason: err.message !== err.code ? err.message : undefined,
        ...(err.details ?? {}),
      });
      return true;
    }
    if (err instanceof AdminMfaError) {
      sendJson(res, err.status, {
        error: err.code,
        reason: err.message,
      });
      return true;
    }
    if (err && typeof err === 'object' && 'code' in err) {
      const code = (err as { code?: unknown }).code;
      if (code === '23514' && (err as {constraint?: string}).constraint === 'wave_c_booking_quota') {
        sendJson(res, 409, { error: 'QUOTA_EXCEEDED' });
        return true;
      }
      if (code === '23505') {
        sendJson(res, 409, { error: 'RESOURCE_CONFLICT' });
        return true;
      }
      if (code === '23503') {
        sendJson(res, 404, { error: 'REFERENCED_RESOURCE_NOT_FOUND' });
        return true;
      }
      if (code === '23514' || code === '22P02') {
        sendJson(res, 400, { error: 'INVALID_REQUEST' });
        return true;
      }
      if (
        code === '08000' ||
        code === '08003' ||
        code === '08006' ||
        code === '57P01' ||
        code === '57P03' ||
        code === 'ECONNREFUSED'
      ) {
        sendJson(res, 503, { error: 'SERVICE_UNAVAILABLE' });
        return true;
      }
      if (code === '42501') {
        sendJson(res, 403, { error: 'FORBIDDEN' });
        return true;
      }
    }
    sendJson(res, 500, { error: 'INTERNAL_SERVER_ERROR' });
    return true;
  }
}
