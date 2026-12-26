/**
 * AtithiOps V14.28 — Product Vehicle Sprint 1: 15 Core `/api/v1` Product Routes
 *
 * Tenant-scoped, deny-by-default RBAC router using `server/auth.ts` (`authenticateRequest`,
 * `requireRoles`, `signSessionToken`) and `src/domain/geoLocation.ts` (`mintBoundGateQrToken`,
 * `verifyBoundGateQrToken`).
 *
 * Never requires or exposes `INTERNAL_API_TOKEN` to the browser.
 * Backed by a clean `ProductStore` interface with an in-memory tenant-isolated default
 * (`persistenceMode: 'memory'`), ready to wire PG16 product tables in V14.29 without
 * altering HTTP contracts.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  authenticateRequest,
  requireRoles,
  signSessionToken,
  type AuthRole,
} from './auth';
import {
  MAX_QR_TOKEN_LENGTH,
  mintBoundGateQrToken,
  verifyBoundGateQrToken,
} from '../src/domain/geoLocation';

const STRICT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES = 1024 * 1024;
const SESSION_TTL_SEC = 8 * 60 * 60; // <= 8h session lifetime
const LOGIN_RATE_LIMIT_MAX = 10;
const LOGIN_RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_QR_TTL_MS = 15 * 60 * 1000;
const DEFAULT_QR_TTL_MS = 5 * 60 * 1000;

export type BookingStatus =
  | 'OPEN'
  | 'ALLOCATED'
  | 'IN_PROGRESS'
  | 'RECONCILING'
  | 'CLOSED'
  | 'CANCELLED';

export type AssignmentStatus = 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'REPLACED';
export type ReportStatus = 'SUBMITTED' | 'APPROVED' | 'REVISION_REQUESTED';
export type DisputeStatus = 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED' | 'REJECTED';

export interface ProductUser {
  sub: string;
  email: string;
  tenantId: string;
  role: Exclude<AuthRole, 'SYSTEM'>;
  displayName: string;
  propertyId: string | null;
}

export interface ProductBooking {
  id: string;
  tenantId: string;
  venueId: string;
  title: string;
  roleCode: string;
  headcount: number;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProductAssignment {
  id: string;
  tenantId: string;
  bookingId: string;
  workerSub: string;
  workerName: string;
  roleCode: string;
  seatNo: number;
  status: AssignmentStatus;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  updatedAt: string;
}

export interface ProductReport {
  id: string;
  tenantId: string;
  bookingId: string;
  submittedBy: string;
  summary: string;
  headcountVerified: number;
  grossAmountPaise: number | null;
  status: ReportStatus;
  reviewerNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProductDispute {
  id: string;
  tenantId: string;
  bookingId: string;
  openedBy: string;
  openedByRole: AuthRole;
  reason: string;
  evidenceNote: string;
  status: DisputeStatus;
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProductStore {
  readonly persistenceMode: 'memory' | 'postgres';
  revokeTokenHash(tokenHash: string, expSec: number): void;
  isTokenHashRevoked(tokenHash: string, nowSec: number): boolean;
  getIdempotencyRecord(
    tenantId: string,
    key: string
  ): { fingerprint: string; bookingId: string } | undefined;
  setIdempotencyRecord(
    tenantId: string,
    key: string,
    fingerprint: string,
    bookingId: string
  ): void;
  listBookings(
    tenantId: string,
    options: { cursor?: string; limit: number }
  ): { items: ProductBooking[]; nextCursor: string | null; total: number };
  getBooking(tenantId: string, bookingId: string): ProductBooking | undefined;
  saveBooking(booking: ProductBooking): void;
  getAssignmentsByBooking(tenantId: string, bookingId: string): ProductAssignment[];
  getAssignment(tenantId: string, assignmentId: string): ProductAssignment | undefined;
  replaceBookingAssignments(
    tenantId: string,
    bookingId: string,
    next: ProductAssignment[]
  ): void;
  saveAssignment(assignment: ProductAssignment): void;
  tryRedeemQrJti(tenantId: string, jti: string, expiresAtMs: number, nowMs: number): boolean;
  getReportsByBooking(tenantId: string, bookingId: string): ProductReport[];
  getReport(tenantId: string, reportId: string): ProductReport | undefined;
  saveReport(report: ProductReport): void;
  getDisputesByBooking(tenantId: string, bookingId: string): ProductDispute[];
  getDispute(tenantId: string, disputeId: string): ProductDispute | undefined;
  saveDispute(dispute: ProductDispute): void;
}

/**
 * Invite-only synthetic pilot accounts (zero hardcoded passwords or secrets).
 * Passcode enforcement is controlled strictly via `PILOT_LOGIN_CODE` env var / context config.
 */
export const PILOT_ACCOUNTS: readonly ProductUser[] = [
  {
    sub: 'usr_buyer_gp',
    email: 'buyer@grandpalace.demo',
    tenantId: '11111111-1111-4111-8111-111111111111',
    role: 'BUYER',
    displayName: 'Ananya Rao (Grand Palace)',
    propertyId: '22222222-2222-4222-8222-222222222201',
  },
  {
    sub: 'usr_agency_dc',
    email: 'agency@deccancrew.demo',
    tenantId: '11111111-1111-4111-8111-111111111111',
    role: 'AGENCY',
    displayName: 'Vikram Nair (Deccan Crew)',
    propertyId: null,
  },
  {
    sub: 'usr_worker_dc',
    email: 'worker@deccancrew.demo',
    tenantId: '11111111-1111-4111-8111-111111111111',
    role: 'WORKER',
    displayName: 'Ravi Kumar (Banquet Captain)',
    propertyId: null,
  },
  {
    sub: 'usr_admin_ops',
    email: 'admin@atithiops.demo',
    tenantId: '11111111-1111-4111-8111-111111111111',
    role: 'ADMIN',
    displayName: 'Ops Admin (Tenant A)',
    propertyId: null,
  },
  {
    sub: 'usr_buyer_rc',
    email: 'buyer@royalcourt.demo',
    tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    role: 'BUYER',
    displayName: 'Meera Desai (Royal Court)',
    propertyId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
  },
  {
    sub: 'usr_admin_rc',
    email: 'admin@royalcourt.demo',
    tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    role: 'ADMIN',
    displayName: 'Ops Admin (Tenant B)',
    propertyId: null,
  },
] as const;

const ALLOWED_BOOKING_TRANSITIONS: Readonly<Record<BookingStatus, ReadonlySet<BookingStatus>>> = {
  OPEN: new Set(['ALLOCATED', 'CANCELLED']),
  ALLOCATED: new Set(['IN_PROGRESS', 'CANCELLED']),
  IN_PROGRESS: new Set(['RECONCILING', 'CANCELLED']),
  RECONCILING: new Set(['CLOSED', 'CANCELLED']),
  CLOSED: new Set([]),
  CANCELLED: new Set([]),
};

const ALLOWED_DISPUTE_TRANSITIONS: Readonly<Record<DisputeStatus, ReadonlySet<DisputeStatus>>> = {
  OPEN: new Set(['UNDER_REVIEW', 'RESOLVED', 'REJECTED']),
  UNDER_REVIEW: new Set(['RESOLVED', 'REJECTED']),
  RESOLVED: new Set([]),
  REJECTED: new Set([]),
};

export function createInMemoryProductStore(): ProductStore {
  const revoked = new Map<string, number>();
  const idempotency = new Map<string, { fingerprint: string; bookingId: string }>();
  const bookings = new Map<string, ProductBooking>();
  const assignments = new Map<string, ProductAssignment>();
  const reports = new Map<string, ProductReport>();
  const disputes = new Map<string, ProductDispute>();
  const redeemedJtis = new Map<string, number>();

  const tKey = (tenantId: string, id: string) => `${tenantId.toLowerCase()}:${id.toLowerCase()}`;

  // Seed one synthetic Tenant A booking so the live shell immediately has realistic non-empty data
  const seedNow = new Date();
  const seedStart = new Date(seedNow.getTime() + 2 * 60 * 60 * 1000).toISOString();
  const seedEnd = new Date(seedNow.getTime() + 8 * 60 * 60 * 1000).toISOString();
  const seedBookingId = '33333333-3333-4333-8333-333333333301';
  bookings.set(tKey('11111111-1111-4111-8111-111111111111', seedBookingId), {
    id: seedBookingId,
    tenantId: '11111111-1111-4111-8111-111111111111',
    venueId: '22222222-2222-4222-8222-222222222201',
    title: 'Grand Ballroom Wedding Reception',
    roleCode: 'BANQUET_SERVER',
    headcount: 12,
    startsAt: seedStart,
    endsAt: seedEnd,
    status: 'OPEN',
    createdBy: 'usr_buyer_gp',
    createdAt: seedNow.toISOString(),
    updatedAt: seedNow.toISOString(),
  });

  return {
    persistenceMode: 'memory',
    revokeTokenHash(tokenHash, expSec) {
      revoked.set(tokenHash, expSec);
    },
    isTokenHashRevoked(tokenHash, nowSec) {
      for (const [k, exp] of revoked) {
        if (exp <= nowSec) revoked.delete(k);
      }
      const exp = revoked.get(tokenHash);
      return exp !== undefined && exp > nowSec;
    },
    getIdempotencyRecord(tenantId, key) {
      return idempotency.get(`${tenantId.toLowerCase()}:${key}`);
    },
    setIdempotencyRecord(tenantId, key, fingerprint, bookingId) {
      idempotency.set(`${tenantId.toLowerCase()}:${key}`, { fingerprint, bookingId });
    },
    listBookings(tenantId, options) {
      const normalizedTenant = tenantId.toLowerCase();
      const all = Array.from(bookings.values())
        .filter((b) => b.tenantId === normalizedTenant)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id.localeCompare(b.id)));
      const total = all.length;
      let startIdx = 0;
      if (options.cursor) {
        const idx = all.findIndex((b) => b.id === options.cursor);
        if (idx >= 0) startIdx = idx + 1;
      }
      const slice = all.slice(startIdx, startIdx + options.limit);
      const nextCursor =
        startIdx + options.limit < total && slice.length > 0 ? slice[slice.length - 1].id : null;
      return { items: slice, nextCursor, total };
    },
    getBooking(tenantId, bookingId) {
      return bookings.get(tKey(tenantId, bookingId));
    },
    saveBooking(booking) {
      bookings.set(tKey(booking.tenantId, booking.id), { ...booking });
    },
    getAssignmentsByBooking(tenantId, bookingId) {
      const normalizedTenant = tenantId.toLowerCase();
      const normalizedBooking = bookingId.toLowerCase();
      return Array.from(assignments.values())
        .filter((a) => a.tenantId === normalizedTenant && a.bookingId === normalizedBooking)
        .sort((a, b) => a.seatNo - b.seatNo);
    },
    getAssignment(tenantId, assignmentId) {
      return assignments.get(tKey(tenantId, assignmentId));
    },
    replaceBookingAssignments(tenantId, bookingId, next) {
      const normalizedTenant = tenantId.toLowerCase();
      const normalizedBooking = bookingId.toLowerCase();
      for (const [k, a] of assignments) {
        if (a.tenantId === normalizedTenant && a.bookingId === normalizedBooking) {
          assignments.delete(k);
        }
      }
      for (const a of next) {
        assignments.set(tKey(a.tenantId, a.id), { ...a });
      }
    },
    saveAssignment(assignment) {
      assignments.set(tKey(assignment.tenantId, assignment.id), { ...assignment });
    },
    tryRedeemQrJti(tenantId, jti, expiresAtMs, nowMs) {
      for (const [k, exp] of redeemedJtis) {
        if (exp <= nowMs) redeemedJtis.delete(k);
      }
      const key = `${tenantId.toLowerCase()}:${jti}`;
      if (redeemedJtis.has(key)) return false;
      redeemedJtis.set(key, expiresAtMs);
      return true;
    },
    getReportsByBooking(tenantId, bookingId) {
      const normalizedTenant = tenantId.toLowerCase();
      const normalizedBooking = bookingId.toLowerCase();
      return Array.from(reports.values()).filter(
        (r) => r.tenantId === normalizedTenant && r.bookingId === normalizedBooking
      );
    },
    getReport(tenantId, reportId) {
      return reports.get(tKey(tenantId, reportId));
    },
    saveReport(report) {
      reports.set(tKey(report.tenantId, report.id), { ...report });
    },
    getDisputesByBooking(tenantId, bookingId) {
      const normalizedTenant = tenantId.toLowerCase();
      const normalizedBooking = bookingId.toLowerCase();
      return Array.from(disputes.values()).filter(
        (d) => d.tenantId === normalizedTenant && d.bookingId === normalizedBooking
      );
    },
    getDispute(tenantId, disputeId) {
      return disputes.get(tKey(tenantId, disputeId));
    },
    saveDispute(dispute) {
      disputes.set(tKey(dispute.tenantId, dispute.id), { ...dispute });
    },
  };
}

export interface ProductApiContext {
  sessionSecret: string;
  qrSigningSecret: string;
  pilotLoginCode?: string;
  nodeEnv?: string;
  store?: ProductStore;
  rateLimitState?: Map<string, number[]>;
}

interface InternalProductApiContext {
  sessionSecret: string;
  qrSigningSecret: string;
  pilotLoginCode: string;
  nodeEnv: string;
  store: ProductStore;
  rateLimitState: Map<string, number[]>;
}

export function createProductApiContext(config?: Partial<ProductApiContext>): InternalProductApiContext {
  const nodeEnv = config?.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const envSession = (config?.sessionSecret ?? process.env.SESSION_SECRET ?? '').trim();
  const envQr = (config?.qrSigningSecret ?? process.env.QR_SIGNING_SECRET ?? '').trim();
  const pilotLoginCode = (config?.pilotLoginCode ?? process.env.PILOT_LOGIN_CODE ?? '').trim();
  // Never use a hardcoded fallback secret; in non-production preview generate ephemeral CSPRNG bytes.
  const sessionSecret =
    envSession || (nodeEnv === 'production' ? '' : crypto.randomBytes(32).toString('hex'));
  const qrSigningSecret =
    envQr || (nodeEnv === 'production' ? '' : crypto.randomBytes(32).toString('hex'));

  return {
    sessionSecret,
    qrSigningSecret,
    pilotLoginCode,
    nodeEnv,
    store: config?.store ?? createInMemoryProductStore(),
    rateLimitState: config?.rateLimitState ?? new Map<string, number[]>(),
  };
}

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

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

function constantTimeEqualStr(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const bufB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractBearerToken(req: IncomingMessage): string | null {
  const raw = Array.isArray(req.headers.authorization)
    ? req.headers.authorization[0]
    : req.headers.authorization;
  if (!raw || typeof raw !== 'string' || !raw.startsWith('Bearer ')) return null;
  const token = raw.slice('Bearer '.length).trim();
  return token || null;
}

function getClientKey(req: IncomingMessage, email: string): string {
  const ip = (req.socket?.remoteAddress ?? 'local').slice(0, 64);
  return `${ip}:${email.slice(0, 128)}`;
}

function checkLoginRateLimit(
  state: Map<string, number[]>,
  key: string,
  nowMs: number
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const cutoff = nowMs - LOGIN_RATE_LIMIT_WINDOW_MS;
  const recent = (state.get(key) ?? []).filter((t) => t > cutoff);
  if (recent.length >= LOGIN_RATE_LIMIT_MAX) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + LOGIN_RATE_LIMIT_WINDOW_MS - nowMs) / 1000));
    state.set(key, recent);
    return { allowed: false, retryAfterSec };
  }
  recent.push(nowMs);
  state.set(key, recent);
  return { allowed: true };
}

function findUserBySub(sub: string): ProductUser | undefined {
  return PILOT_ACCOUNTS.find((u) => u.sub === sub);
}

function parseIsoTimestamp(val: unknown): string | null {
  if (typeof val !== 'string' || !val.trim()) return null;
  const ms = Date.parse(val);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function headerValue(req: IncomingMessage, name: string): string | undefined {
  const raw = req.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0];
  return typeof raw === 'string' ? raw : undefined;
}

function authenticateProductRequest(
  req: IncomingMessage,
  ctx: InternalProductApiContext
) {
  const rawToken = extractBearerToken(req);
  if (!rawToken) {
    return { ok: false as const, status: 401, error: 'UNAUTHORIZED' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const claims = authenticateRequest(req, { secret: ctx.sessionSecret, nowSec });
  if (!claims) {
    return { ok: false as const, status: 401, error: 'UNAUTHORIZED' };
  }
  const tokenHash = hashToken(rawToken);
  if (ctx.store.isTokenHashRevoked(tokenHash, nowSec)) {
    return { ok: false as const, status: 401, error: 'TOKEN_REVOKED' };
  }
  return { ok: true as const, claims, rawToken, tokenHash, nowSec };
}

/**
 * Handles all 15 `/api/v1/*` product routes.
 * Returns `true` if the request path started with `/api/v1/` and was handled.
 */
export async function handleProductApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  rawCtx: ProductApiContext | InternalProductApiContext
): Promise<boolean> {
  const rawUrl = req.url ?? '/';
  const [pathname, queryStr = ''] = rawUrl.split('?');
  if (!pathname.startsWith('/api/v1/')) {
    return false;
  }
  const ctx: InternalProductApiContext =
    'store' in rawCtx && rawCtx.store && 'rateLimitState' in rawCtx && rawCtx.rateLimitState
      ? (rawCtx as InternalProductApiContext)
      : createProductApiContext(rawCtx);

  const method = req.method ?? 'GET';
  const params = new URLSearchParams(queryStr);

  // 1. POST /api/v1/auth/login
  if (method === 'POST' && pathname === '/api/v1/auth/login') {
    if (!ctx.sessionSecret) {
      sendJson(res, 503, { error: 'AUTH_NOT_CONFIGURED' });
      return true;
    }
    if (ctx.nodeEnv === 'production' && !ctx.pilotLoginCode) {
      sendJson(res, 503, { error: 'PILOT_LOGIN_CODE_REQUIRED_IN_PRODUCTION' });
      return true;
    }
    const bodyRes = await readJsonObject(req);
    if (!bodyRes.ok) {
      sendJson(res, bodyRes.status, { error: bodyRes.error });
      return true;
    }
    const emailRaw = typeof bodyRes.value.email === 'string' ? bodyRes.value.email.trim().toLowerCase() : '';
    const roleRaw = typeof bodyRes.value.role === 'string' ? bodyRes.value.role.trim().toUpperCase() : '';
    const passcodeRaw = typeof bodyRes.value.passcode === 'string' ? bodyRes.value.passcode : '';

    if (!emailRaw || !roleRaw) {
      sendJson(res, 400, { error: 'EMAIL_AND_ROLE_REQUIRED' });
      return true;
    }

    const rate = checkLoginRateLimit(ctx.rateLimitState, getClientKey(req, emailRaw), Date.now());
    if (!rate.allowed) {
      sendJson(
        res,
        429,
        { error: 'RATE_LIMITED', retryAfterSec: rate.retryAfterSec },
        { 'Retry-After': String(rate.retryAfterSec) }
      );
      return true;
    }

    // Constant-time match against invite-only pilot accounts
    let matched: ProductUser | undefined;
    for (const candidate of PILOT_ACCOUNTS) {
      const emailOk = constantTimeEqualStr(emailRaw, candidate.email);
      const roleOk = constantTimeEqualStr(roleRaw, candidate.role);
      if (emailOk && roleOk) {
        matched = candidate;
      }
    }

    if (ctx.pilotLoginCode) {
      const passcodeOk = constantTimeEqualStr(passcodeRaw, ctx.pilotLoginCode);
      if (!matched || !passcodeOk) {
        sendJson(res, 401, { error: 'INVALID_CREDENTIALS' });
        return true;
      }
    } else if (!matched) {
      sendJson(res, 401, { error: 'INVITE_ONLY_ACCOUNT_NOT_FOUND' });
      return true;
    }

    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + SESSION_TTL_SEC;
    const token = signSessionToken(
      {
        sub: matched.sub,
        tenantId: matched.tenantId,
        role: matched.role,
        typ: 'session',
        iat,
        exp,
      },
      ctx.sessionSecret
    );
    sendJson(res, 200, {
      token,
      expiresAt: new Date(exp * 1000).toISOString(),
      persistenceMode: ctx.store.persistenceMode,
      authMode: ctx.pilotLoginCode ? 'PASSCODE_ENFORCED' : 'DEV_INVITE_EMAIL_ROLE',
      user: {
        sub: matched.sub,
        tenantId: matched.tenantId,
        role: matched.role,
        displayName: matched.displayName,
        propertyId: matched.propertyId,
      },
    });
    return true;
  }

  // All remaining /api/v1/* routes require a valid, non-revoked session Bearer token.
  const auth = authenticateProductRequest(req, ctx);
  if (!auth.ok) {
    sendJson(res, auth.status, { error: auth.error });
    return true;
  }
  const { claims } = auth;

  // 2. POST /api/v1/auth/logout
  if (method === 'POST' && pathname === '/api/v1/auth/logout') {
    ctx.store.revokeTokenHash(auth.tokenHash, claims.exp);
    sendJson(res, 200, { loggedOut: true, persistenceMode: ctx.store.persistenceMode });
    return true;
  }

  // 3. GET /api/v1/me
  if (method === 'GET' && pathname === '/api/v1/me') {
    const profile = findUserBySub(claims.sub);
    sendJson(res, 200, {
      sub: claims.sub,
      tenantId: claims.tenantId,
      role: claims.role,
      displayName: profile?.displayName ?? claims.sub,
      propertyId: profile?.propertyId ?? null,
      persistenceMode: ctx.store.persistenceMode,
    });
    return true;
  }

  // 4. GET /api/v1/bookings
  if (method === 'GET' && pathname === '/api/v1/bookings') {
    const rawLimit = Number(params.get('limit') ?? '20');
    const limit =
      Number.isSafeInteger(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 50) : 20;
    const cursor = params.get('cursor')?.trim() || undefined;
    const page = ctx.store.listBookings(claims.tenantId, { cursor, limit });
    sendJson(res, 200, {
      items: page.items,
      nextCursor: page.nextCursor,
      total: page.total,
      persistenceMode: ctx.store.persistenceMode,
    });
    return true;
  }

  // 5. POST /api/v1/bookings
  if (method === 'POST' && pathname === '/api/v1/bookings') {
    const check = requireRoles(claims, ['BUYER', 'ADMIN']);
    if (!check.ok) {
      sendJson(res, check.status, { error: check.error });
      return true;
    }
    const idempotencyKey = (headerValue(req, 'idempotency-key') ?? '').trim();
    if (!idempotencyKey || idempotencyKey.length > 128) {
      sendJson(res, 400, { error: 'IDEMPOTENCY_KEY_REQUIRED' });
      return true;
    }
    const bodyRes = await readJsonObject(req);
    if (!bodyRes.ok) {
      sendJson(res, bodyRes.status, { error: bodyRes.error });
      return true;
    }
    const title = typeof bodyRes.value.title === 'string' ? bodyRes.value.title.trim() : '';
    const roleCode =
      typeof bodyRes.value.roleCode === 'string' ? bodyRes.value.roleCode.trim().toUpperCase() : '';
    const headcount = bodyRes.value.headcount;
    const startsAt = parseIsoTimestamp(bodyRes.value.startsAt);
    const endsAt = parseIsoTimestamp(bodyRes.value.endsAt);
    const profile = findUserBySub(claims.sub);
    const venueId =
      typeof bodyRes.value.venueId === 'string' && bodyRes.value.venueId.trim()
        ? bodyRes.value.venueId.trim()
        : profile?.propertyId ?? 'venue-main';

    if (
      title.length < 3 ||
      title.length > 120 ||
      !roleCode ||
      roleCode.length > 40 ||
      typeof headcount !== 'number' ||
      !Number.isSafeInteger(headcount) ||
      headcount < 1 ||
      headcount > 500 ||
      !startsAt ||
      !endsAt ||
      Date.parse(endsAt) <= Date.parse(startsAt)
    ) {
      sendJson(res, 400, { error: 'INVALID_BOOKING_PAYLOAD' });
      return true;
    }

    const fingerprint = crypto
      .createHash('sha256')
      .update(JSON.stringify({ title, roleCode, headcount, startsAt, endsAt, venueId }))
      .digest('hex');
    const existingIdem = ctx.store.getIdempotencyRecord(claims.tenantId, idempotencyKey);
    if (existingIdem) {
      if (existingIdem.fingerprint !== fingerprint) {
        sendJson(res, 409, { error: 'IDEMPOTENCY_CONFLICT' });
        return true;
      }
      const existingBooking = ctx.store.getBooking(claims.tenantId, existingIdem.bookingId);
      sendJson(res, 200, {
        booking: existingBooking,
        idempotentReplay: true,
        persistenceMode: ctx.store.persistenceMode,
      });
      return true;
    }

    const nowIso = new Date().toISOString();
    const booking: ProductBooking = {
      id: crypto.randomUUID(),
      tenantId: claims.tenantId,
      venueId,
      title,
      roleCode,
      headcount,
      startsAt,
      endsAt,
      status: 'OPEN',
      createdBy: claims.sub,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    ctx.store.saveBooking(booking);
    ctx.store.setIdempotencyRecord(claims.tenantId, idempotencyKey, fingerprint, booking.id);
    sendJson(res, 201, {
      booking,
      idempotentReplay: false,
      persistenceMode: ctx.store.persistenceMode,
    });
    return true;
  }

  // Match /api/v1/bookings/:id and sub-resources
  const bookingMatch = pathname.match(/^\/api\/v1\/bookings\/([^/]+)$/);
  if (bookingMatch) {
    const bookingId = decodeURIComponent(bookingMatch[1]);
    if (!STRICT_UUID_REGEX.test(bookingId)) {
      sendJson(res, 404, { error: 'NOT_FOUND' });
      return true;
    }
    const booking = ctx.store.getBooking(claims.tenantId, bookingId);
    if (!booking) {
      sendJson(res, 404, { error: 'NOT_FOUND' });
      return true;
    }

    // 6. GET /api/v1/bookings/:id
    if (method === 'GET') {
      sendJson(res, 200, {
        booking,
        assignments: ctx.store.getAssignmentsByBooking(claims.tenantId, booking.id),
        reports: ctx.store.getReportsByBooking(claims.tenantId, booking.id),
        disputes: ctx.store.getDisputesByBooking(claims.tenantId, booking.id),
        persistenceMode: ctx.store.persistenceMode,
      });
      return true;
    }

    // 7. PATCH /api/v1/bookings/:id
    if (method === 'PATCH') {
      const check = requireRoles(claims, ['BUYER', 'ADMIN']);
      if (!check.ok) {
        sendJson(res, check.status, { error: check.error });
        return true;
      }
      const bodyRes = await readJsonObject(req);
      if (!bodyRes.ok) {
        sendJson(res, bodyRes.status, { error: bodyRes.error });
        return true;
      }
      const nextStatus =
        typeof bodyRes.value.status === 'string'
          ? (bodyRes.value.status.trim().toUpperCase() as BookingStatus)
          : undefined;
      if (!nextStatus || !ALLOWED_BOOKING_TRANSITIONS[booking.status].has(nextStatus)) {
        sendJson(res, 409, {
          error: 'INVALID_STATE_TRANSITION',
          from: booking.status,
          to: nextStatus ?? null,
        });
        return true;
      }
      const updated: ProductBooking = {
        ...booking,
        status: nextStatus,
        updatedAt: new Date().toISOString(),
      };
      ctx.store.saveBooking(updated);
      sendJson(res, 200, { booking: updated, persistenceMode: ctx.store.persistenceMode });
      return true;
    }
  }

  // 8. PUT /api/v1/bookings/:id/assignments
  const bookingAssignmentsMatch = pathname.match(/^\/api\/v1\/bookings\/([^/]+)\/assignments$/);
  if (bookingAssignmentsMatch && method === 'PUT') {
    const check = requireRoles(claims, ['AGENCY', 'ADMIN']);
    if (!check.ok) {
      sendJson(res, check.status, { error: check.error });
      return true;
    }
    const bookingId = decodeURIComponent(bookingAssignmentsMatch[1]);
    const booking = STRICT_UUID_REGEX.test(bookingId)
      ? ctx.store.getBooking(claims.tenantId, bookingId)
      : undefined;
    if (!booking) {
      sendJson(res, 404, { error: 'NOT_FOUND' });
      return true;
    }
    if (booking.status === 'CLOSED' || booking.status === 'CANCELLED') {
      sendJson(res, 409, { error: 'INVALID_STATE_TRANSITION', from: booking.status });
      return true;
    }
    const bodyRes = await readJsonObject(req);
    if (!bodyRes.ok) {
      sendJson(res, bodyRes.status, { error: bodyRes.error });
      return true;
    }
    const rawList = bodyRes.value.assignments;
    if (!Array.isArray(rawList) || rawList.length === 0 || rawList.length > booking.headcount) {
      sendJson(res, 400, { error: 'INVALID_ASSIGNMENTS_ROSTER' });
      return true;
    }
    const nowIso = new Date().toISOString();
    const nextAssignments: ProductAssignment[] = [];
    for (let i = 0; i < rawList.length; i += 1) {
      const row = rawList[i];
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        sendJson(res, 400, { error: 'INVALID_ASSIGNMENT_ROW' });
        return true;
      }
      const r = row as Record<string, unknown>;
      const workerSub = typeof r.workerSub === 'string' ? r.workerSub.trim() : '';
      const workerName = typeof r.workerName === 'string' ? r.workerName.trim() : '';
      const roleCode =
        typeof r.roleCode === 'string' && r.roleCode.trim()
          ? r.roleCode.trim().toUpperCase()
          : booking.roleCode;
      if (!workerSub || !workerName) {
        sendJson(res, 400, { error: 'INVALID_ASSIGNMENT_ROW' });
        return true;
      }
      const seatNo =
        typeof r.seatNo === 'number' && Number.isSafeInteger(r.seatNo) && r.seatNo > 0
          ? r.seatNo
          : i + 1;
      nextAssignments.push({
        id: crypto.randomUUID(),
        tenantId: claims.tenantId,
        bookingId: booking.id,
        workerSub,
        workerName,
        roleCode,
        seatNo,
        status: 'OFFERED',
        checkedInAt: null,
        checkedOutAt: null,
        updatedAt: nowIso,
      });
    }
    ctx.store.replaceBookingAssignments(claims.tenantId, booking.id, nextAssignments);
    const updatedBooking: ProductBooking =
      booking.status === 'OPEN'
        ? { ...booking, status: 'ALLOCATED', updatedAt: nowIso }
        : booking;
    if (updatedBooking !== booking) ctx.store.saveBooking(updatedBooking);
    sendJson(res, 200, {
      booking: updatedBooking,
      assignments: nextAssignments,
      persistenceMode: ctx.store.persistenceMode,
    });
    return true;
  }

  // 9. PATCH /api/v1/assignments/:id
  const assignmentMatch = pathname.match(/^\/api\/v1\/assignments\/([^/]+)$/);
  if (assignmentMatch && method === 'PATCH') {
    const check = requireRoles(claims, ['WORKER', 'AGENCY', 'ADMIN']);
    if (!check.ok) {
      sendJson(res, check.status, { error: check.error });
      return true;
    }
    const assignmentId = decodeURIComponent(assignmentMatch[1]);
    const assignment = STRICT_UUID_REGEX.test(assignmentId)
      ? ctx.store.getAssignment(claims.tenantId, assignmentId)
      : undefined;
    if (!assignment) {
      sendJson(res, 404, { error: 'NOT_FOUND' });
      return true;
    }
    if (claims.role === 'WORKER' && assignment.workerSub !== claims.sub) {
      sendJson(res, 403, { error: 'FORBIDDEN' });
      return true;
    }
    const bodyRes = await readJsonObject(req);
    if (!bodyRes.ok) {
      sendJson(res, bodyRes.status, { error: bodyRes.error });
      return true;
    }
    const status =
      typeof bodyRes.value.status === 'string'
        ? bodyRes.value.status.trim().toUpperCase()
        : '';
    if (status !== 'ACCEPTED' && status !== 'DECLINED' && status !== 'REPLACED') {
      sendJson(res, 400, { error: 'INVALID_ASSIGNMENT_STATUS' });
      return true;
    }
    const updated: ProductAssignment = {
      ...assignment,
      status,
      updatedAt: new Date().toISOString(),
    };
    ctx.store.saveAssignment(updated);
    sendJson(res, 200, { assignment: updated, persistenceMode: ctx.store.persistenceMode });
    return true;
  }

  // 10. POST /api/v1/assignments/:id/gate-token
  const gateTokenMatch = pathname.match(/^\/api\/v1\/assignments\/([^/]+)\/gate-token$/);
  if (gateTokenMatch && method === 'POST') {
    const check = requireRoles(claims, ['BUYER', 'AGENCY', 'ADMIN']);
    if (!check.ok) {
      sendJson(res, check.status, { error: check.error });
      return true;
    }
    if (!ctx.qrSigningSecret) {
      sendJson(res, 503, { error: 'QR_SIGNING_NOT_CONFIGURED' });
      return true;
    }
    const assignmentId = decodeURIComponent(gateTokenMatch[1]);
    const assignment = STRICT_UUID_REGEX.test(assignmentId)
      ? ctx.store.getAssignment(claims.tenantId, assignmentId)
      : undefined;
    if (!assignment) {
      sendJson(res, 404, { error: 'NOT_FOUND' });
      return true;
    }
    const booking = ctx.store.getBooking(claims.tenantId, assignment.bookingId);
    if (!booking) {
      sendJson(res, 404, { error: 'NOT_FOUND' });
      return true;
    }
    const bodyRes = await readJsonObject(req);
    if (!bodyRes.ok) {
      sendJson(res, bodyRes.status, { error: bodyRes.error });
      return true;
    }
    let ttlMs = DEFAULT_QR_TTL_MS;
    if (bodyRes.value.ttlMs !== undefined) {
      if (
        typeof bodyRes.value.ttlMs !== 'number' ||
        !Number.isSafeInteger(bodyRes.value.ttlMs) ||
        bodyRes.value.ttlMs <= 0 ||
        bodyRes.value.ttlMs > MAX_QR_TTL_MS
      ) {
        sendJson(res, 400, { error: 'INVALID_TTL' });
        return true;
      }
      ttlMs = bodyRes.value.ttlMs;
    }
    const nowMs = Date.now();
    const jti = crypto.randomUUID();
    const token = mintBoundGateQrToken({
      tenantId: claims.tenantId,
      venueId: booking.venueId,
      assignmentId: assignment.id,
      jti,
      nowMs,
      secret: ctx.qrSigningSecret,
      ttlMs,
    });
    sendJson(res, 200, {
      token,
      jti,
      expiresAtMs: nowMs + ttlMs,
      tenantId: claims.tenantId,
      venueId: booking.venueId,
      assignmentId: assignment.id,
      persistenceMode: ctx.store.persistenceMode,
    });
    return true;
  }

  // 11. POST /api/v1/assignments/:id/clock
  const clockMatch = pathname.match(/^\/api\/v1\/assignments\/([^/]+)\/clock$/);
  if (clockMatch && method === 'POST') {
    const check = requireRoles(claims, ['AGENCY', 'WORKER', 'ADMIN']);
    if (!check.ok) {
      sendJson(res, check.status, { error: check.error });
      return true;
    }
    if (!ctx.qrSigningSecret) {
      sendJson(res, 503, { error: 'QR_SIGNING_NOT_CONFIGURED' });
      return true;
    }
    const assignmentId = decodeURIComponent(clockMatch[1]);
    const assignment = STRICT_UUID_REGEX.test(assignmentId)
      ? ctx.store.getAssignment(claims.tenantId, assignmentId)
      : undefined;
    if (!assignment) {
      sendJson(res, 404, { error: 'NOT_FOUND' });
      return true;
    }
    if (claims.role === 'WORKER' && assignment.workerSub !== claims.sub) {
      sendJson(res, 403, { error: 'FORBIDDEN' });
      return true;
    }
    const booking = ctx.store.getBooking(claims.tenantId, assignment.bookingId);
    if (!booking) {
      sendJson(res, 404, { error: 'NOT_FOUND' });
      return true;
    }
    const bodyRes = await readJsonObject(req);
    if (!bodyRes.ok) {
      sendJson(res, bodyRes.status, { error: bodyRes.error });
      return true;
    }
    const token = typeof bodyRes.value.token === 'string' ? bodyRes.value.token.trim() : '';
    const action =
      bodyRes.value.action === 'CHECK_OUT' ? 'CHECK_OUT' : 'CHECK_IN';
    if (!token || token.length > MAX_QR_TOKEN_LENGTH) {
      sendJson(res, 400, { error: 'INVALID_QR_TOKEN' });
      return true;
    }
    const nowMs = Date.now();
    const verified = verifyBoundGateQrToken({
      token,
      expectedTenantId: claims.tenantId,
      expectedVenueId: booking.venueId,
      expectedAssignmentId: assignment.id,
      nowMs,
      secret: ctx.qrSigningSecret,
    });
    if (!verified.valid || !verified.jti || !verified.expiresAtMs) {
      sendJson(res, 401, { error: 'INVALID_QR_TOKEN', reason: verified.reason ?? 'Invalid token' });
      return true;
    }
    const redeemed = ctx.store.tryRedeemQrJti(
      claims.tenantId,
      verified.jti,
      verified.expiresAtMs,
      nowMs
    );
    if (!redeemed) {
      sendJson(res, 409, {
        error: 'QR_ALREADY_USED',
        reason: 'Single-use QR gate token has already been consumed.',
      });
      return true;
    }
    const nowIso = new Date(nowMs).toISOString();
    const updatedAssignment: ProductAssignment = {
      ...assignment,
      checkedInAt: action === 'CHECK_IN' ? nowIso : assignment.checkedInAt ?? nowIso,
      checkedOutAt: action === 'CHECK_OUT' ? nowIso : assignment.checkedOutAt,
      updatedAt: nowIso,
    };
    ctx.store.saveAssignment(updatedAssignment);
    if (action === 'CHECK_IN' && booking.status === 'ALLOCATED') {
      ctx.store.saveBooking({ ...booking, status: 'IN_PROGRESS', updatedAt: nowIso });
    }
    sendJson(res, 200, {
      clocked: true,
      action,
      jti: verified.jti,
      assignment: updatedAssignment,
      persistenceMode: ctx.store.persistenceMode,
    });
    return true;
  }

  // 12. POST /api/v1/bookings/:id/reports
  const bookingReportsMatch = pathname.match(/^\/api\/v1\/bookings\/([^/]+)\/reports$/);
  if (bookingReportsMatch && method === 'POST') {
    const check = requireRoles(claims, ['AGENCY', 'ADMIN']);
    if (!check.ok) {
      sendJson(res, check.status, { error: check.error });
      return true;
    }
    const bookingId = decodeURIComponent(bookingReportsMatch[1]);
    const booking = STRICT_UUID_REGEX.test(bookingId)
      ? ctx.store.getBooking(claims.tenantId, bookingId)
      : undefined;
    if (!booking) {
      sendJson(res, 404, { error: 'NOT_FOUND' });
      return true;
    }
    const bodyRes = await readJsonObject(req);
    if (!bodyRes.ok) {
      sendJson(res, bodyRes.status, { error: bodyRes.error });
      return true;
    }
    const summary = typeof bodyRes.value.summary === 'string' ? bodyRes.value.summary.trim() : '';
    const headcountVerified = bodyRes.value.headcountVerified;
    const grossAmountPaise = bodyRes.value.grossAmountPaise;
    if (
      !summary ||
      summary.length > 2000 ||
      typeof headcountVerified !== 'number' ||
      !Number.isSafeInteger(headcountVerified) ||
      headcountVerified < 0 ||
      headcountVerified > booking.headcount ||
      (grossAmountPaise !== undefined &&
        (typeof grossAmountPaise !== 'number' ||
          !Number.isSafeInteger(grossAmountPaise) ||
          grossAmountPaise < 0))
    ) {
      sendJson(res, 400, { error: 'INVALID_REPORT_PAYLOAD' });
      return true;
    }
    const nowIso = new Date().toISOString();
    const report: ProductReport = {
      id: crypto.randomUUID(),
      tenantId: claims.tenantId,
      bookingId: booking.id,
      submittedBy: claims.sub,
      summary,
      headcountVerified,
      grossAmountPaise: typeof grossAmountPaise === 'number' ? grossAmountPaise : null,
      status: 'SUBMITTED',
      reviewerNote: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    ctx.store.saveReport(report);
    const updatedBooking: ProductBooking =
      booking.status === 'IN_PROGRESS'
        ? { ...booking, status: 'RECONCILING', updatedAt: nowIso }
        : booking;
    if (updatedBooking !== booking) ctx.store.saveBooking(updatedBooking);
    sendJson(res, 201, {
      report,
      booking: updatedBooking,
      persistenceMode: ctx.store.persistenceMode,
    });
    return true;
  }

  // 13. PATCH /api/v1/reports/:id
  const reportMatch = pathname.match(/^\/api\/v1\/reports\/([^/]+)$/);
  if (reportMatch && method === 'PATCH') {
    const check = requireRoles(claims, ['BUYER', 'ADMIN']);
    if (!check.ok) {
      sendJson(res, check.status, { error: check.error });
      return true;
    }
    const reportId = decodeURIComponent(reportMatch[1]);
    const report = STRICT_UUID_REGEX.test(reportId)
      ? ctx.store.getReport(claims.tenantId, reportId)
      : undefined;
    if (!report) {
      sendJson(res, 404, { error: 'NOT_FOUND' });
      return true;
    }
    const bodyRes = await readJsonObject(req);
    if (!bodyRes.ok) {
      sendJson(res, bodyRes.status, { error: bodyRes.error });
      return true;
    }
    const status =
      typeof bodyRes.value.status === 'string'
        ? bodyRes.value.status.trim().toUpperCase()
        : '';
    const note =
      typeof bodyRes.value.note === 'string' ? bodyRes.value.note.trim().slice(0, 1000) : null;
    if (status !== 'APPROVED' && status !== 'REVISION_REQUESTED') {
      sendJson(res, 400, { error: 'INVALID_REPORT_STATUS' });
      return true;
    }
    const nowIso = new Date().toISOString();
    const updatedReport: ProductReport = {
      ...report,
      status,
      reviewerNote: note || report.reviewerNote,
      updatedAt: nowIso,
    };
    ctx.store.saveReport(updatedReport);
    const booking = ctx.store.getBooking(claims.tenantId, report.bookingId);
    const updatedBooking =
      booking && status === 'APPROVED' && booking.status === 'RECONCILING'
        ? { ...booking, status: 'CLOSED' as const, updatedAt: nowIso }
        : booking;
    if (updatedBooking && booking && updatedBooking !== booking) {
      ctx.store.saveBooking(updatedBooking);
    }
    sendJson(res, 200, {
      report: updatedReport,
      booking: updatedBooking ?? null,
      persistenceMode: ctx.store.persistenceMode,
    });
    return true;
  }

  // 14. POST /api/v1/bookings/:id/disputes
  const bookingDisputesMatch = pathname.match(/^\/api\/v1\/bookings\/([^/]+)\/disputes$/);
  if (bookingDisputesMatch && method === 'POST') {
    const check = requireRoles(claims, ['BUYER', 'AGENCY', 'WORKER', 'ADMIN']);
    if (!check.ok) {
      sendJson(res, check.status, { error: check.error });
      return true;
    }
    const bookingId = decodeURIComponent(bookingDisputesMatch[1]);
    const booking = STRICT_UUID_REGEX.test(bookingId)
      ? ctx.store.getBooking(claims.tenantId, bookingId)
      : undefined;
    if (!booking) {
      sendJson(res, 404, { error: 'NOT_FOUND' });
      return true;
    }
    const bodyRes = await readJsonObject(req);
    if (!bodyRes.ok) {
      sendJson(res, bodyRes.status, { error: bodyRes.error });
      return true;
    }
    const reason = typeof bodyRes.value.reason === 'string' ? bodyRes.value.reason.trim() : '';
    const evidenceNote =
      typeof bodyRes.value.evidenceNote === 'string' ? bodyRes.value.evidenceNote.trim() : '';
    if (!reason || reason.length > 200 || !evidenceNote || evidenceNote.length > 2000) {
      sendJson(res, 400, { error: 'INVALID_DISPUTE_PAYLOAD' });
      return true;
    }
    const nowIso = new Date().toISOString();
    const dispute: ProductDispute = {
      id: crypto.randomUUID(),
      tenantId: claims.tenantId,
      bookingId: booking.id,
      openedBy: claims.sub,
      openedByRole: claims.role,
      reason,
      evidenceNote,
      status: 'OPEN',
      resolutionNote: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    ctx.store.saveDispute(dispute);
    sendJson(res, 201, { dispute, persistenceMode: ctx.store.persistenceMode });
    return true;
  }

  // 15. PATCH /api/v1/disputes/:id
  const disputeMatch = pathname.match(/^\/api\/v1\/disputes\/([^/]+)$/);
  if (disputeMatch && method === 'PATCH') {
    const check = requireRoles(claims, ['ADMIN']);
    if (!check.ok) {
      sendJson(res, check.status, { error: check.error });
      return true;
    }
    const disputeId = decodeURIComponent(disputeMatch[1]);
    const dispute = STRICT_UUID_REGEX.test(disputeId)
      ? ctx.store.getDispute(claims.tenantId, disputeId)
      : undefined;
    if (!dispute) {
      sendJson(res, 404, { error: 'NOT_FOUND' });
      return true;
    }
    const bodyRes = await readJsonObject(req);
    if (!bodyRes.ok) {
      sendJson(res, bodyRes.status, { error: bodyRes.error });
      return true;
    }
    const status =
      typeof bodyRes.value.status === 'string'
        ? (bodyRes.value.status.trim().toUpperCase() as DisputeStatus)
        : undefined;
    const resolutionNote =
      typeof bodyRes.value.resolutionNote === 'string'
        ? bodyRes.value.resolutionNote.trim().slice(0, 2000)
        : '';
    if (!status || !ALLOWED_DISPUTE_TRANSITIONS[dispute.status].has(status)) {
      sendJson(res, 409, {
        error: 'INVALID_STATE_TRANSITION',
        from: dispute.status,
        to: status ?? null,
      });
      return true;
    }
    if ((status === 'RESOLVED' || status === 'REJECTED') && !resolutionNote) {
      sendJson(res, 400, { error: 'RESOLUTION_NOTE_REQUIRED' });
      return true;
    }
    const updated: ProductDispute = {
      ...dispute,
      status,
      resolutionNote: resolutionNote || dispute.resolutionNote,
      updatedAt: new Date().toISOString(),
    };
    ctx.store.saveDispute(updated);
    sendJson(res, 200, { dispute: updated, persistenceMode: ctx.store.persistenceMode });
    return true;
  }

  sendJson(res, 404, { error: 'NOT_FOUND', path: pathname });
  return true;
}
