/**
 * AtithiOps V4 — Fail-Closed Node HTTP Handler for Pending AGENCY & ADMIN Routes
 *
 * Implements all 7 AGENCY + 1 ADMIN `INTEGRATION_PENDING` endpoints:
 *   - GET /api/v1/pending/agency/dispatch/board        (`agency.dispatch.board`)
 *   - GET /api/v1/pending/agency/dispatch/transport    (`agency.dispatch.transport`)
 *   - GET /api/v1/pending/agency/dispatch/reports      (`agency.dispatch.reports`)
 *   - GET /api/v1/pending/agency/vault/pf-esic         (`agency.vault.pf-esic`)
 *   - GET /api/v1/pending/agency/vault/licences        (`agency.vault.licences`)
 *   - GET /api/v1/pending/agency/vault/insurance       (`agency.vault.insurance`)
 *   - GET /api/v1/pending/agency/settlements/summary   (`agency.settlements.summary`)
 *   - GET /api/v1/pending/admin/compliance/vendor-docs (`admin.compliance.vendor-docs`)
 *
 * Security & Persistence Invariants:
 *   - Zero external dependencies beyond `node:http`.
 *   - Strict fail-closed `401 UNAUTHENTICATED`, `403 FORBIDDEN`, `405 METHOD_NOT_ALLOWED`,
 *     `503 DB_UNAVAILABLE`, `503 DB_ROLE_UNSAFE`.
 *   - `SET LOCAL ROLE app_runtime` + `set_config('app.tenant_id', $1, true)` inside transaction.
 *   - Parameterized SQL (`$1, $2...`) only; zero dynamic identifier interpolation.
 *   - Exact `BigInt` unsigned integer string paise (`₹0` worker fee invariant); zero `Number()` on `*_paise`.
 *   - Keyset pagination (`1..100`, default `25`) bound strictly to route + tenant.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { parsePendingLimit } from './v4PendingPagination';
import { setMethodAllowHeader } from './v4MethodAllowHeader';

export type PendingAgencyOperationalRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export interface PendingAgencyPrincipal {
  readonly userId: string;
  readonly tenantId: string;
  readonly role: PendingAgencyOperationalRole | string;
}

export type PendingAgencyAuthOutcome =
  | { readonly ok: true; readonly principal: PendingAgencyPrincipal }
  | {
      readonly ok: false;
      readonly status?: 401 | 403;
      readonly code?: string;
      readonly error?: string;
    };

export interface PendingAgencyPoolClient {
  query(sql: string, params?: readonly unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  release(err?: Error | boolean): void;
}

export interface PendingAgencyPool {
  connect(): Promise<PendingAgencyPoolClient>;
  query(sql: string, params?: readonly unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface PendingAgencyDeps {
  readonly authenticate: (
    req: IncomingMessage
  ) => Promise<PendingAgencyAuthOutcome> | PendingAgencyAuthOutcome;
  readonly pool: PendingAgencyPool | null | undefined;
  readonly txRole?: 'app_runtime';
  readonly now?: () => Date;
}

export type ComplianceValidityStatus =
  | 'VALID'
  | 'EXPIRING_SOON'
  | 'EXPIRED'
  | 'PENDING_REVIEW'
  | 'REJECTED';

const EXPIRING_SOON_THRESHOLD_DAYS = 30;
const DEFAULT_PAGE_LIMIT = 25;
const MAX_PAGE_LIMIT = 100;
const DB_ROLE_CACHE_TTL_MS = 60_000;
const IST_OFFSET_MS = 19_800_000; // UTC+05:30
const STRICT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PG_TS_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::?\d{2})?)$/;
const B64U_RE = /^[A-Za-z0-9_-]+$/;

interface RouteSpec {
  readonly destinationId: string;
  readonly path: string;
  readonly allowedRoles: ReadonlySet<string>;
}

const ROUTES: readonly RouteSpec[] = [
  {
    destinationId: 'agency.dispatch.board',
    path: '/api/v1/pending/agency/dispatch/board',
    allowedRoles: new Set(['AGENCY', 'ADMIN']),
  },
  {
    destinationId: 'agency.dispatch.transport',
    path: '/api/v1/pending/agency/dispatch/transport',
    allowedRoles: new Set(['AGENCY', 'ADMIN']),
  },
  {
    destinationId: 'agency.dispatch.reports',
    path: '/api/v1/pending/agency/dispatch/reports',
    allowedRoles: new Set(['AGENCY', 'ADMIN']),
  },
  {
    destinationId: 'agency.vault.pf-esic',
    path: '/api/v1/pending/agency/vault/pf-esic',
    allowedRoles: new Set(['AGENCY', 'ADMIN']),
  },
  {
    destinationId: 'agency.vault.licences',
    path: '/api/v1/pending/agency/vault/licences',
    allowedRoles: new Set(['AGENCY', 'ADMIN']),
  },
  {
    destinationId: 'agency.vault.insurance',
    path: '/api/v1/pending/agency/vault/insurance',
    allowedRoles: new Set(['AGENCY', 'ADMIN']),
  },
  {
    destinationId: 'agency.settlements.summary',
    path: '/api/v1/pending/agency/settlements/summary',
    allowedRoles: new Set(['AGENCY', 'ADMIN']),
  },
  {
    destinationId: 'admin.compliance.vendor-docs',
    path: '/api/v1/pending/admin/compliance/vendor-docs',
    allowedRoles: new Set(['ADMIN']),
  },
];

const ROUTE_BY_PATH: ReadonlyMap<string, RouteSpec> = new Map(
  ROUTES.map((r) => [r.path, r])
);

const verifiedRoleCache = new WeakMap<
  PendingAgencyPool,
  { readonly isSafe: boolean; readonly checkedAtMs: number }
>();

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(extraHeaders ?? {}),
  });
  res.end(JSON.stringify(body));
}

function sendErr(
  res: ServerResponse,
  status: number,
  code: string,
  error: string,
  extraHeaders?: Record<string, string>
): void {
  sendJson(res, status, { ok: false, code, error }, extraHeaders);
}

function parseUrl(req: IncomingMessage): URL | null {
  try {
    return new URL(req.url ?? '/', 'http://localhost');
  } catch {
    return null;
  }
}

function getTodayIst(now: Date): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function parseIsoDateDaysDiff(expiryDate: string, todayIst: string): number | null {
  if (!ISO_DATE_RE.test(expiryDate) || !ISO_DATE_RE.test(todayIst)) return null;
  const expMs = Date.parse(`${expiryDate}T00:00:00.000Z`);
  const todayMs = Date.parse(`${todayIst}T00:00:00.000Z`);
  if (!Number.isFinite(expMs) || !Number.isFinite(todayMs)) return null;
  return Math.floor((expMs - todayMs) / 86_400_000);
}

/**
 * Classifies compliance/statutory document validity relative to current IST calendar date.
 */
export function classifyComplianceValidity(
  storedStatus: string,
  latestReviewDecision: string | null,
  expiryDate: string,
  todayIst: string
): {
  readonly resolvedDecision: 'PENDING' | 'VERIFIED' | 'REJECTED';
  readonly validityStatus: ComplianceValidityStatus;
  readonly isCurrentlyValid: boolean;
  readonly daysRemaining: number | null;
} {
  const effective = (latestReviewDecision ?? storedStatus).toUpperCase();
  const daysRemaining = parseIsoDateDaysDiff(expiryDate, todayIst);

  if (effective === 'REJECTED') {
    return {
      resolvedDecision: 'REJECTED',
      validityStatus: 'REJECTED',
      isCurrentlyValid: false,
      daysRemaining,
    };
  }
  if (effective !== 'VERIFIED') {
    return {
      resolvedDecision: 'PENDING',
      validityStatus: 'PENDING_REVIEW',
      isCurrentlyValid: false,
      daysRemaining,
    };
  }
  if (daysRemaining === null || daysRemaining < 0) {
    return {
      resolvedDecision: 'VERIFIED',
      validityStatus: 'EXPIRED',
      isCurrentlyValid: false,
      daysRemaining,
    };
  }
  if (daysRemaining <= EXPIRING_SOON_THRESHOLD_DAYS) {
    return {
      resolvedDecision: 'VERIFIED',
      validityStatus: 'EXPIRING_SOON',
      isCurrentlyValid: true,
      daysRemaining,
    };
  }
  return {
    resolvedDecision: 'VERIFIED',
    validityStatus: 'VALID',
    isCurrentlyValid: true,
    daysRemaining,
  };
}

/**
 * Strictly parses unsigned integer paise from PG `BIGINT::text` / `bigint` / integer into
 * canonical decimal-string representation (zero `Number()` conversion on `*_paise`).
 */
export function parseUnsignedPaiseString(raw: unknown): string {
  if (typeof raw === 'bigint') {
    if (raw < 0n) throw new Error('NEGATIVE_PAISE');
    return raw.toString(10);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new Error('INVALID_PAISE_STRING');
    }
    return BigInt(trimmed).toString(10);
  }
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) {
    return BigInt(raw).toString(10);
  }
  throw new Error('UNSUPPORTED_PAISE_VALUE');
}

// [V4-PENDING-PAGINATION] Delegates to the shared limit contract. The previous copy differed from BUYER only
// in wording ('... between 1 and 100' vs '... positive integer'), which no assertion depended on, and matched
// BUYER on behaviour (clamp to MAX_PAGE_LIMIT, 400 INVALID_LIMIT).
function parsePaginationLimit(
  rawLimit: string | null
): { ok: true; limit: number } | { ok: false; code: 'INVALID_LIMIT'; error: string } {
  const parsed = parsePendingLimit(rawLimit, {
    defaultLimit: DEFAULT_PAGE_LIMIT,
    maxLimit: MAX_PAGE_LIMIT,
  });
  return parsed.ok ? { ok: true, limit: parsed.limit } : { ok: false, code: parsed.code, error: parsed.error };
}

interface KeysetCursor {
  readonly createdAt: string;
  readonly id: string;
}

function encodeKeysetCursor(createdAt: string, id: string, destinationId: string, tenantId: string): string {
  return Buffer.from(
    JSON.stringify({ t: createdAt, id: id.toLowerCase(), d: destinationId, tn: tenantId.toLowerCase() }),
    'utf8'
  ).toString('base64url');
}

function decodeKeysetCursor(
  rawCursor: string | null,
  expectedDestinationId: string,
  expectedTenantId: string
): { ok: true; cursor: KeysetCursor | null } | { ok: false; error: string } {
  if (rawCursor === null || rawCursor.trim() === '') {
    return { ok: true, cursor: null };
  }
  const trimmed = rawCursor.trim();
  if (trimmed.length > 512 || !B64U_RE.test(trimmed)) {
    return { ok: false, error: 'Invalid pagination cursor encoding' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(trimmed, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, error: 'Invalid pagination cursor payload' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Invalid pagination cursor structure' };
  }
  const rec = parsed as Record<string, unknown>;
  if (
    typeof rec.t !== 'string' ||
    !PG_TS_RE.test(rec.t) ||
    typeof rec.id !== 'string' ||
    !STRICT_UUID_RE.test(rec.id) ||
    rec.d !== expectedDestinationId ||
    typeof rec.tn !== 'string' ||
    rec.tn.toLowerCase() !== expectedTenantId.toLowerCase()
  ) {
    return { ok: false, error: 'Pagination cursor scope or format is invalid' };
  }
  return { ok: true, cursor: { createdAt: rec.t, id: rec.id.toLowerCase() } };
}

async function ensureRestrictedDbRole(
  pool: PendingAgencyPool,
  txRole?: 'app_runtime'
): Promise<'ok' | 'unsafe' | 'unavailable'> {
  const nowMs = Date.now();
  const cached = verifiedRoleCache.get(pool);
  if (cached && nowMs - cached.checkedAtMs < DB_ROLE_CACHE_TTL_MS) {
    return cached.isSafe ? 'ok' : 'unsafe';
  }
  try {
    let row: { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
    if (txRole === 'app_runtime') {
      const client = await pool.connect();
      let releaseErr: Error | undefined;
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE app_runtime');
        const q = await client.query(
          `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1`
        );
        row = q.rows[0] as { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
        await client.query('COMMIT');
      } catch {
        try {
          await client.query('ROLLBACK');
        } catch (rbErr: unknown) {
          releaseErr = rbErr instanceof Error ? rbErr : new Error('ROLLBACK_FAILED');
          const rawCode =
            typeof rbErr === 'object' && rbErr !== null && 'code' in rbErr
              ? (rbErr as { code?: unknown }).code
              : undefined;
          const safeCode =
            typeof rawCode === 'string' && /^[A-Z0-9_]{1,32}$/i.test(rawCode)
              ? rawCode
              : 'UNKNOWN_ERROR';
          console.warn(`[v4PendingAgencyApi] DB role check ROLLBACK failed code=${safeCode}`);
        }
        return 'unavailable';
      } finally {
        client.release(releaseErr);
      }
    } else {
      const q = await pool.query(
        `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1`
      );
      row = q.rows[0] as { rolsuper?: unknown; rolbypassrls?: unknown } | undefined;
    }
    const isSafe = Boolean(row && row.rolsuper === false && row.rolbypassrls === false);
    verifiedRoleCache.set(pool, { isSafe, checkedAtMs: nowMs });
    return isSafe ? 'ok' : 'unsafe';
  } catch {
    return 'unavailable';
  }
}

async function runTenantReadTx<T>(
  pool: PendingAgencyPool,
  principal: PendingAgencyPrincipal,
  txRole: 'app_runtime' | undefined,
  fn: (client: PendingAgencyPoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  let releaseErr: Error | undefined;
  try {
    await client.query('BEGIN');
    if (txRole === 'app_runtime') {
      await client.query('SET LOCAL ROLE app_runtime');
    }
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [
      principal.tenantId.toLowerCase(),
    ]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rbErr: unknown) {
      releaseErr = rbErr instanceof Error ? rbErr : new Error('ROLLBACK_FAILED');
      const rawCode =
        typeof rbErr === 'object' && rbErr !== null && 'code' in rbErr
          ? (rbErr as { code?: unknown }).code
          : undefined;
      const safeCode =
        typeof rawCode === 'string' && /^[A-Z0-9_]{1,32}$/i.test(rawCode)
          ? rawCode
          : 'UNKNOWN_ERROR';
      console.warn(`[v4PendingAgencyApi] Read TX ROLLBACK failed code=${safeCode}`);
    }
    throw err;
  } finally {
    client.release(releaseErr);
  }
}

function mapComplianceRow(row: Record<string, unknown>, todayIst: string) {
  const storedStatus = String(row.status ?? 'PENDING');
  const latestReviewDecision = row.review_decision == null ? null : String(row.review_decision);
  const expiryDate = String(row.expiry_date ?? '');
  const validity = classifyComplianceValidity(storedStatus, latestReviewDecision, expiryDate, todayIst);

  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    agencyUserId: String(row.agency_user_id),
    docType: String(row.doc_type),
    refMasked: String(row.ref_masked),
    expiryDate,
    storedStatus,
    latestReviewDecision,
    resolvedDecision: validity.resolvedDecision,
    validityStatus: validity.validityStatus,
    isCurrentlyValid: validity.isCurrentlyValid,
    daysRemaining: validity.daysRemaining,
    createdAt: String(row.created_at_cursor),
  };
}

function paginateRows<T extends { createdAt: string; id: string }>(
  items: T[],
  limit: number,
  destinationId: string,
  tenantId: string
): { items: T[]; hasMore: boolean; nextCursor: string | null } {
  const hasMore = items.length > limit;
  const pageItems = hasMore ? items.slice(0, limit) : items;
  const last = pageItems.length > 0 ? pageItems[pageItems.length - 1] : null;
  return {
    items: pageItems,
    hasMore,
    nextCursor: hasMore && last ? encodeKeysetCursor(last.createdAt, last.id, destinationId, tenantId) : null,
  };
}

/**
 * Fail-closed Node HTTP request dispatcher for the 7 AGENCY + 1 ADMIN
 * `INTEGRATION_PENDING` endpoints. Returns `true` if handled, `false` otherwise.
 */
export async function handlePendingAgencyRequest(
  req: IncomingMessage,
  res: ServerResponse,
  deps: PendingAgencyDeps
): Promise<boolean> {
  const url = parseUrl(req);
  if (!url) return false;

  const route = ROUTE_BY_PATH.get(url.pathname);
  if (!route) return false;

  // 1. Strict authentication (fail-closed 401 UNAUTHENTICATED / 403 CSRF-Origin)
  const auth = await deps.authenticate(req);
  if (!auth.ok) {
    if (auth.status === 403) {
      sendErr(res, 403, auth.code ?? 'FORBIDDEN', auth.error ?? 'Forbidden');
      return true;
    }
    sendErr(res, 401, auth.code ?? 'UNAUTHENTICATED', auth.error ?? 'Authentication required');
    return true;
  }

  const principal = auth.principal;
  if (!STRICT_UUID_RE.test(principal.tenantId) || !STRICT_UUID_RE.test(principal.userId)) {
    sendErr(res, 403, 'FORBIDDEN', 'Verified tenant and actor identity required');
    return true;
  }

  // 1b. Family gate: this module only admits AGENCY and ADMIN. Per-route allowedRoles (below) narrows further,
  //     e.g. vendor-docs is ADMIN only, so an AGENCY caller still gets 403 there.
  if (principal.role !== 'AGENCY' && principal.role !== 'ADMIN') {
    sendErr(res, 403, 'FORBIDDEN', `Role "${principal.role}" is not permitted to access pending agency routes`);
    return true;
  }

  // 2. Method enforcement -> 405 METHOD_NOT_ALLOWED
  const method = (req.method ?? 'GET').toUpperCase();
  if (method !== 'GET') {
    setMethodAllowHeader(res, ['GET']); // RFC 9110 15.5.6
    sendErr(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported for this endpoint', {
      Allow: 'GET',
    });
    return true;
  }

  // 3. Role allowlist check -> 403 FORBIDDEN (zero SYSTEM role; ADMIN-only for vendor-docs)
  if (!route.allowedRoles.has(principal.role)) {
    sendErr(
      res,
      403,
      'FORBIDDEN',
      `Role "${principal.role}" is not permitted to access ${route.destinationId}`
    );
    return true;
  }

  // 4. Keyset pagination validation -> 400 INVALID_LIMIT / INVALID_CURSOR
  const limitRes = parsePaginationLimit(url.searchParams.get('limit'));
  if (!limitRes.ok) {
    // The code comes from the shared parser, not a literal, so the router cannot re-brand the error later.
    sendErr(res, 400, limitRes.code, limitRes.error);
    return true;
  }
  const cursorRes = decodeKeysetCursor(
    url.searchParams.get('cursor'),
    route.destinationId,
    principal.tenantId
  );
  if (!cursorRes.ok) {
    sendErr(res, 400, 'INVALID_CURSOR', cursorRes.error);
    return true;
  }

  // 5. Pool & restricted DB role safety gate -> 503 DB_UNAVAILABLE / DB_ROLE_UNSAFE
  const pool = deps.pool;
  if (!pool) {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
    return true;
  }
  const effectiveTxRole = deps.txRole ?? 'app_runtime';
  const roleState = await ensureRestrictedDbRole(pool, effectiveTxRole);
  if (roleState === 'unsafe') {
    sendErr(res, 503, 'DB_ROLE_UNSAFE', 'Database connection role is not restricted');
    return true;
  }
  if (roleState === 'unavailable') {
    sendErr(res, 503, 'DB_UNAVAILABLE', 'Database persistence unavailable');
    return true;
  }

  const limit = limitRes.limit;
  const fetchLimit = limit + 1;
  const cursor = cursorRes.cursor;
  const tenantId = principal.tenantId.toLowerCase();
  const actorUserId = principal.userId.toLowerCase();
  const isAgencyScoped = principal.role === 'AGENCY';
  const now = deps.now ? deps.now() : new Date();
  const todayIst = getTodayIst(now);

  try {
    const payload = await runTenantReadTx(pool, principal, effectiveTxRole, async (client) => {
      switch (route.destinationId) {
        case 'agency.dispatch.board': {
          const params: unknown[] = [tenantId, isAgencyScoped ? actorUserId : null, fetchLimit];
          if (cursor) {
            params.push(cursor.createdAt, cursor.id);
          }
          // Two static SQL texts selected by predicate instead of one interpolated clause fragment:
          // the keyset predicate now lives inside the SQL body, so the sql-template guard can prove the
          // query is fully parameter-bound. The texts differ ONLY by that single AND line, and the params
          // arrays are unchanged (the 2 extra binds still appear only when a cursor is present).
          // CPO #007 + the 0309c59 HOLD: `OR b.agency_tenant_id = $1::uuid` is now gone from BOTH texts.
          // It was not a redundant convenience clause - `b.tenant_id = $1::uuid` is already required above,
          // and bookings in this deployment are written with agency_tenant_id = the tenant id, so the
          // disjunct evaluated TRUE for essentially every in-scope row and voided the per-actor `$2`
          // binding entirely. The effect: one agency user's dispatch board listed bookings staffed by a
          // DIFFERENT agency user in the same tenant (booking titles, headcount, starts_at/ends_at,
          // property id and allocated_count of another agency's work). AGENCY now sees a booking only
          // when it actually holds a worker_shift_assignment on it (`wsa2.agency_user_id = $2::uuid`),
          // exactly like `agency.dispatch.transport`; ADMIN keeps the tenant-wide `$2 IS NULL` branch.
          // Pinned from the database by [PENDING-AGENCY-PG16-13] (pre-fix: colleague bookings visible).
          const sqlKeysetPair1NoCursor = `SELECT b.id,
                    b.tenant_id,
                    b.property_id,
                    b.title,
                    b.role_code,
                    b.headcount,
                    b.starts_at::text AS starts_at,
                    b.ends_at::text AS ends_at,
                    b.status,
                    b.created_at::text AS created_at_cursor,
                    (
                      SELECT COUNT(*)::int
                      FROM atithi_product_v1.worker_shift_assignments wsa
                      WHERE wsa.tenant_id = b.tenant_id
                        AND wsa.booking_id = b.id
                        AND wsa.status IN ('ACTIVE', 'CONFIRMED')
                    ) AS allocated_count
             FROM atithi_product_v1.bookings b
             WHERE b.tenant_id = $1::uuid
               AND (
                 $2::uuid IS NULL
                 OR EXISTS (
                   SELECT 1 FROM atithi_product_v1.worker_shift_assignments wsa2
                   WHERE wsa2.tenant_id = b.tenant_id
                     AND wsa2.booking_id = b.id
                     AND wsa2.agency_user_id = $2::uuid
                 )
               )
             ORDER BY b.created_at DESC, b.id DESC
             LIMIT $3`;
          const sqlKeysetPair1Keyset = `SELECT b.id,
                    b.tenant_id,
                    b.property_id,
                    b.title,
                    b.role_code,
                    b.headcount,
                    b.starts_at::text AS starts_at,
                    b.ends_at::text AS ends_at,
                    b.status,
                    b.created_at::text AS created_at_cursor,
                    (
                      SELECT COUNT(*)::int
                      FROM atithi_product_v1.worker_shift_assignments wsa
                      WHERE wsa.tenant_id = b.tenant_id
                        AND wsa.booking_id = b.id
                        AND wsa.status IN ('ACTIVE', 'CONFIRMED')
                    ) AS allocated_count
             FROM atithi_product_v1.bookings b
             WHERE b.tenant_id = $1::uuid
               AND (
                 $2::uuid IS NULL
                 OR EXISTS (
                   SELECT 1 FROM atithi_product_v1.worker_shift_assignments wsa2
                   WHERE wsa2.tenant_id = b.tenant_id
                     AND wsa2.booking_id = b.id
                     AND wsa2.agency_user_id = $2::uuid
                 )
               )
               AND (b.created_at, b.id) < ($4::timestamptz, $5::uuid)
             ORDER BY b.created_at DESC, b.id DESC
             LIMIT $3`;
          const q = await client.query(cursor ? sqlKeysetPair1Keyset : sqlKeysetPair1NoCursor,
            params
          );
          const mapped = q.rows.map((r) => ({
            id: String(r.id),
            tenantId: String(r.tenant_id),
            propertyId: String(r.property_id),
            title: String(r.title),
            roleCode: String(r.role_code),
            headcount: Number(r.headcount ?? 0),
            allocatedCount: Number(r.allocated_count ?? 0),
            startsAt: String(r.starts_at),
            endsAt: String(r.ends_at),
            status: String(r.status),
            createdAt: String(r.created_at_cursor),
          }));
          return {
            destinationId: route.destinationId,
            ...paginateRows(mapped, limit, route.destinationId, tenantId),
          };
        }

        case 'agency.dispatch.transport': {
          const params: unknown[] = [tenantId, isAgencyScoped ? actorUserId : null, fetchLimit];
          if (cursor) {
            params.push(cursor.createdAt, cursor.id);
          }
          // Two static SQL texts selected by predicate instead of one interpolated clause fragment:
          // the keyset predicate now lives inside the SQL body, so the sql-template guard can prove the
          // query is fully parameter-bound. The texts differ ONLY by that single AND line, and the params
          // arrays are unchanged (the 2 extra binds still appear only when a cursor is present).
          //
          // 0309c59 HOLD: the EXISTS used to match on (tenant, worker, agency_user) only. `shift_ref` is
          // the booking id as text (the writer validates it: server/pilotOpsApi.ts:1008 inserts it and
          // A51-06 rejects unsafe refs; the reader joins `b.id::text = sa.shift_ref` at
          // server/pilotOpsApi.ts:895,919,942), so an alert about booking B was visible to EVERY agency
          // that employed that worker anywhere in the tenant - including agencies that never staffed B,
          // and including assignments already CLOSED/CANCELLED. The join now also requires
          // wsa.status IN ('ACTIVE','CONFIRMED') and wsa.booking_id::text = sa.shift_ref, so a worker
          // shared by two agencies leaks nothing: each agency sees only alerts for the bookings it
          // actually holds a live assignment on. Text-side uuid->text comparison (not shift_ref::uuid)
          // keeps a legacy non-UUID ref from raising 22P02 and killing the whole read.
          // Pinned by [PENDING-AGENCY-PG16-14] (pre-fix: the shared worker's other-agency alert leaked).
          const sqlKeysetPair2NoCursor = `SELECT sa.id,
                    sa.tenant_id,
                    sa.shift_ref,
                    sa.alert_type,
                    sa.eta_minutes,
                    sa.status,
                    sa.resolved_at::text AS resolved_at,
                    sa.created_at::text AS created_at_cursor
             FROM atithi_product_v1.shift_alerts sa
             WHERE sa.tenant_id = $1::uuid
               AND (
                 $2::uuid IS NULL
                 OR EXISTS (
                   SELECT 1 FROM atithi_product_v1.worker_shift_assignments wsa
                   WHERE wsa.tenant_id = sa.tenant_id
                     AND wsa.worker_user_id = sa.worker_user_id
                     AND wsa.agency_user_id = $2::uuid
                     AND wsa.status IN ('ACTIVE', 'CONFIRMED')
                     AND wsa.booking_id::text = sa.shift_ref
                 )
               )
             ORDER BY sa.created_at DESC, sa.id DESC
             LIMIT $3`;
          const sqlKeysetPair2Keyset = `SELECT sa.id,
                    sa.tenant_id,
                    sa.shift_ref,
                    sa.alert_type,
                    sa.eta_minutes,
                    sa.status,
                    sa.resolved_at::text AS resolved_at,
                    sa.created_at::text AS created_at_cursor
             FROM atithi_product_v1.shift_alerts sa
             WHERE sa.tenant_id = $1::uuid
               AND (
                 $2::uuid IS NULL
                 OR EXISTS (
                   SELECT 1 FROM atithi_product_v1.worker_shift_assignments wsa
                   WHERE wsa.tenant_id = sa.tenant_id
                     AND wsa.worker_user_id = sa.worker_user_id
                     AND wsa.agency_user_id = $2::uuid
                     AND wsa.status IN ('ACTIVE', 'CONFIRMED')
                     AND wsa.booking_id::text = sa.shift_ref
                 )
               )
               AND (sa.created_at, sa.id) < ($4::timestamptz, $5::uuid)
             ORDER BY sa.created_at DESC, sa.id DESC
             LIMIT $3`;
          const q = await client.query(cursor ? sqlKeysetPair2Keyset : sqlKeysetPair2NoCursor,
            params
          );
          const mapped = q.rows.map((r) => ({
            id: String(r.id),
            tenantId: String(r.tenant_id),
            shiftRef: String(r.shift_ref),
            alertType: String(r.alert_type),
            etaMinutes: r.eta_minutes == null ? null : Number(r.eta_minutes),
            status: String(r.status),
            resolvedAt: r.resolved_at == null ? null : String(r.resolved_at),
            createdAt: String(r.created_at_cursor),
          }));
          return {
            destinationId: route.destinationId,
            ...paginateRows(mapped, limit, route.destinationId, tenantId),
          };
        }

        case 'agency.dispatch.reports': {
          const params: unknown[] = [tenantId, isAgencyScoped ? actorUserId : null, fetchLimit];
          if (cursor) {
            params.push(cursor.createdAt, cursor.id);
          }
          // Two static SQL texts selected by predicate instead of one interpolated clause fragment:
          // the keyset predicate now lives inside the SQL body, so the sql-template guard can prove the
          // query is fully parameter-bound. The texts differ ONLY by that single AND line, and the params
          // arrays are unchanged (the 2 extra binds still appear only when a cursor is present).
          const sqlKeysetPair3NoCursor = `SELECT rr.id,
                    rr.tenant_id,
                    rr.booking_id,
                    b.title AS booking_title,
                    rr.revision_no,
                    rr.verified_headcount,
                    rr.status,
                    rr.evidence_fingerprint,
                    rr.created_at::text AS created_at_cursor
             FROM atithi_product_v1.report_revisions rr
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = rr.tenant_id AND b.id = rr.booking_id
             WHERE rr.tenant_id = $1::uuid
               AND (
                 $2::uuid IS NULL
                 OR rr.submitted_by = $2::uuid
               )
             ORDER BY rr.created_at DESC, rr.id DESC
             LIMIT $3`;
          const sqlKeysetPair3Keyset = `SELECT rr.id,
                    rr.tenant_id,
                    rr.booking_id,
                    b.title AS booking_title,
                    rr.revision_no,
                    rr.verified_headcount,
                    rr.status,
                    rr.evidence_fingerprint,
                    rr.created_at::text AS created_at_cursor
             FROM atithi_product_v1.report_revisions rr
             JOIN atithi_product_v1.bookings b
               ON b.tenant_id = rr.tenant_id AND b.id = rr.booking_id
             WHERE rr.tenant_id = $1::uuid
               AND (
                 $2::uuid IS NULL
                 OR rr.submitted_by = $2::uuid
               )
               AND (rr.created_at, rr.id) < ($4::timestamptz, $5::uuid)
             ORDER BY rr.created_at DESC, rr.id DESC
             LIMIT $3`;
          const q = await client.query(cursor ? sqlKeysetPair3Keyset : sqlKeysetPair3NoCursor,
            params
          );
          const mapped = q.rows.map((r) => ({
            id: String(r.id),
            tenantId: String(r.tenant_id),
            bookingId: String(r.booking_id),
            bookingTitle: String(r.booking_title),
            revisionNo: Number(r.revision_no),
            verifiedHeadcount: Number(r.verified_headcount),
            status: String(r.status),
            evidenceFingerprint: r.evidence_fingerprint == null ? null : String(r.evidence_fingerprint),
            createdAt: String(r.created_at_cursor),
          }));
          return {
            destinationId: route.destinationId,
            ...paginateRows(mapped, limit, route.destinationId, tenantId),
          };
        }

        case 'agency.vault.pf-esic':
        case 'agency.vault.licences':
        case 'agency.vault.insurance': {
          // [PF-ESIC-BUCKET-CONTAINMENT] Fix A (forensic audit finding, zero schema change).
          // `agency.vault.pf-esic` previously answered from ['LABOUR_LICENSE', 'GST_REG'] — a
          // semantic cross-bucket leak: neither is PF/ESIC statutory evidence (EPFO/ESIC are the
          // labour-welfare rails; LABOUR_LICENSE is a state licence and GST_REG is a tax
          // registration). Surfacing them under a PF/ESIC heading manufactures compliance proof
          // that does not exist, which is exactly what a compliance vault must never do.
          // The bucket is therefore EMPTY until a genuine PF/ESIC doc_type exists in
          // atithi_product_v1.agency_compliance_docs. The bound SQL predicate is DELIBERATELY
          // KEPT (`d.doc_type = ANY($3::text[])` with `'{}'::text[]`) rather than dropping the
          // clause: the query shape, parameter binding ($3 = docTypes, $4 = fetchLimit, $5/$6 =
          // keyset cursor) and the fail-closed posture stay identical, so re-enabling this bucket
          // later is a one-line data change with no SQL rewrite and no way to accidentally widen
          // the tenant/actor scoping.
          const docTypes: readonly string[] =
            route.destinationId === 'agency.vault.pf-esic'
              ? []
              : route.destinationId === 'agency.vault.licences'
                ? ['LABOUR_LICENSE', 'FSSAI', 'POLICE_VERIFICATION']
                : ['INSURANCE'];

          const params: unknown[] = [tenantId, isAgencyScoped ? actorUserId : null, docTypes, fetchLimit];
          if (cursor) {
            params.push(cursor.createdAt, cursor.id);
          }
          // Two static SQL texts selected by predicate instead of one interpolated clause fragment:
          // the keyset predicate now lives inside the SQL body, so the sql-template guard can prove the
          // query is fully parameter-bound. The texts differ ONLY by that single AND line, and the params
          // arrays are unchanged (the 2 extra binds still appear only when a cursor is present).
          const sqlKeysetPair4NoCursor = `SELECT d.id,
                    d.tenant_id,
                    d.agency_user_id,
                    d.doc_type,
                    d.ref_masked,
                    d.expiry_date::text AS expiry_date,
                    d.status,
                    r.decision AS review_decision,
                    d.created_at::text AS created_at_cursor
             FROM atithi_product_v1.agency_compliance_docs d
             LEFT JOIN LATERAL (
               SELECT rev.decision
               FROM atithi_product_v1.agency_compliance_doc_reviews rev
               WHERE rev.tenant_id = d.tenant_id
                 AND rev.doc_id = d.id
               ORDER BY rev.created_at DESC, rev.id DESC
               LIMIT 1
             ) r ON TRUE
             WHERE d.tenant_id = $1::uuid
               AND ($2::uuid IS NULL OR d.agency_user_id = $2::uuid)
               AND d.doc_type = ANY($3::text[])
             ORDER BY d.created_at DESC, d.id DESC
             LIMIT $4`;
          const sqlKeysetPair4Keyset = `SELECT d.id,
                    d.tenant_id,
                    d.agency_user_id,
                    d.doc_type,
                    d.ref_masked,
                    d.expiry_date::text AS expiry_date,
                    d.status,
                    r.decision AS review_decision,
                    d.created_at::text AS created_at_cursor
             FROM atithi_product_v1.agency_compliance_docs d
             LEFT JOIN LATERAL (
               SELECT rev.decision
               FROM atithi_product_v1.agency_compliance_doc_reviews rev
               WHERE rev.tenant_id = d.tenant_id
                 AND rev.doc_id = d.id
               ORDER BY rev.created_at DESC, rev.id DESC
               LIMIT 1
             ) r ON TRUE
             WHERE d.tenant_id = $1::uuid
               AND ($2::uuid IS NULL OR d.agency_user_id = $2::uuid)
               AND d.doc_type = ANY($3::text[])
               AND (d.created_at, d.id) < ($5::timestamptz, $6::uuid)
             ORDER BY d.created_at DESC, d.id DESC
             LIMIT $4`;
          const q = await client.query(cursor ? sqlKeysetPair4Keyset : sqlKeysetPair4NoCursor,
            params
          );
          const mapped = q.rows.map((r) => mapComplianceRow(r, todayIst));
          return {
            destinationId: route.destinationId,
            todayIst,
            ...paginateRows(mapped, limit, route.destinationId, tenantId),
          };
        }

        case 'agency.settlements.summary': {
          const params: unknown[] = [tenantId, isAgencyScoped ? actorUserId : null, fetchLimit];
          if (cursor) {
            params.push(cursor.createdAt, cursor.id);
          }
          // Two static SQL texts selected by predicate instead of one interpolated clause fragment:
          // the keyset predicate now lives inside the SQL body, so the sql-template guard can prove the
          // query is fully parameter-bound. The texts differ ONLY by that single AND line, and the params
          // arrays are unchanged (the 2 extra binds still appear only when a cursor is present).
          const sqlKeysetPair5NoCursor = `SELECT gi.id,
                    gi.tenant_id,
                    gi.booking_id,
                    gi.org_user_id,
                    gi.fy_code,
                    gi.invoice_number,
                    gi.taxable_paise::text AS taxable_paise,
                    gi.gst_paise::text AS gst_paise,
                    gi.total_paise::text AS total_paise,
                    gi.sac_code,
                    gi.issue_date::text AS issue_date,
                    gi.created_at::text AS created_at_cursor
             FROM atithi_product_v1.gst_invoices gi
             WHERE gi.tenant_id = $1::uuid
               AND ($2::uuid IS NULL OR gi.org_user_id = $2::uuid)
             ORDER BY gi.created_at DESC, gi.id DESC
             LIMIT $3`;
          const sqlKeysetPair5Keyset = `SELECT gi.id,
                    gi.tenant_id,
                    gi.booking_id,
                    gi.org_user_id,
                    gi.fy_code,
                    gi.invoice_number,
                    gi.taxable_paise::text AS taxable_paise,
                    gi.gst_paise::text AS gst_paise,
                    gi.total_paise::text AS total_paise,
                    gi.sac_code,
                    gi.issue_date::text AS issue_date,
                    gi.created_at::text AS created_at_cursor
             FROM atithi_product_v1.gst_invoices gi
             WHERE gi.tenant_id = $1::uuid
               AND ($2::uuid IS NULL OR gi.org_user_id = $2::uuid)
               AND (gi.created_at, gi.id) < ($4::timestamptz, $5::uuid)
             ORDER BY gi.created_at DESC, gi.id DESC
             LIMIT $3`;
          const q = await client.query(cursor ? sqlKeysetPair5Keyset : sqlKeysetPair5NoCursor,
            params
          );

          let pageTaxableSum = 0n;
          let pageGstSum = 0n;
          let pageTotalSum = 0n;

          const mapped = q.rows.map((r) => {
            const taxablePaise = parseUnsignedPaiseString(r.taxable_paise);
            const gstPaise = parseUnsignedPaiseString(r.gst_paise);
            const totalPaise = parseUnsignedPaiseString(r.total_paise);
            if (r.worker_fee_paise !== undefined && r.worker_fee_paise !== null) {
              const fee = parseUnsignedPaiseString(r.worker_fee_paise);
              if (fee !== '0') {
                throw new Error('WORKER_FEE_INVARIANT_VIOLATION');
              }
            }
            return {
              id: String(r.id),
              tenantId: String(r.tenant_id),
              bookingId: r.booking_id == null ? null : String(r.booking_id),
              orgUserId: String(r.org_user_id),
              fyCode: String(r.fy_code),
              invoiceNumber: String(r.invoice_number),
              taxablePaise,
              gstPaise,
              totalPaise,
              workerFeePaise: '0',
              sacCode: String(r.sac_code),
              issueDate: String(r.issue_date),
              createdAt: String(r.created_at_cursor),
            };
          });

          const paged = paginateRows(mapped, limit, route.destinationId, tenantId);
          for (const item of paged.items) {
            pageTaxableSum += BigInt(item.taxablePaise);
            pageGstSum += BigInt(item.gstPaise);
            pageTotalSum += BigInt(item.totalPaise);
          }

          return {
            destinationId: route.destinationId,
            currency: 'INR',
            workerFeePaise: '0',
            summary: {
              batchCount: paged.items.length,
              taxablePaiseTotal: pageTaxableSum.toString(10),
              gstPaiseTotal: pageGstSum.toString(10),
              grossPaiseTotal: pageTotalSum.toString(10),
              workerFeePaiseTotal: '0',
            },
            ...paged,
          };
        }

        case 'admin.compliance.vendor-docs': {
          const params: unknown[] = [tenantId, fetchLimit];
          if (cursor) {
            params.push(cursor.createdAt, cursor.id);
          }
          // Two static SQL texts selected by predicate instead of one interpolated clause fragment:
          // the keyset predicate now lives inside the SQL body, so the sql-template guard can prove the
          // query is fully parameter-bound. The texts differ ONLY by that single AND line, and the params
          // arrays are unchanged (the 2 extra binds still appear only when a cursor is present).
          const sqlKeysetPair6NoCursor = `SELECT d.id,
                    d.tenant_id,
                    d.agency_user_id,
                    d.doc_type,
                    d.ref_masked,
                    d.expiry_date::text AS expiry_date,
                    d.status,
                    r.decision AS review_decision,
                    d.created_at::text AS created_at_cursor
             FROM atithi_product_v1.agency_compliance_docs d
             LEFT JOIN LATERAL (
               SELECT rev.decision
               FROM atithi_product_v1.agency_compliance_doc_reviews rev
               WHERE rev.tenant_id = d.tenant_id
                 AND rev.doc_id = d.id
               ORDER BY rev.created_at DESC, rev.id DESC
               LIMIT 1
             ) r ON TRUE
             WHERE d.tenant_id = $1::uuid
             ORDER BY d.created_at DESC, d.id DESC
             LIMIT $2`;
          const sqlKeysetPair6Keyset = `SELECT d.id,
                    d.tenant_id,
                    d.agency_user_id,
                    d.doc_type,
                    d.ref_masked,
                    d.expiry_date::text AS expiry_date,
                    d.status,
                    r.decision AS review_decision,
                    d.created_at::text AS created_at_cursor
             FROM atithi_product_v1.agency_compliance_docs d
             LEFT JOIN LATERAL (
               SELECT rev.decision
               FROM atithi_product_v1.agency_compliance_doc_reviews rev
               WHERE rev.tenant_id = d.tenant_id
                 AND rev.doc_id = d.id
               ORDER BY rev.created_at DESC, rev.id DESC
               LIMIT 1
             ) r ON TRUE
             WHERE d.tenant_id = $1::uuid
               AND (d.created_at, d.id) < ($3::timestamptz, $4::uuid)
             ORDER BY d.created_at DESC, d.id DESC
             LIMIT $2`;
          const q = await client.query(cursor ? sqlKeysetPair6Keyset : sqlKeysetPair6NoCursor,
            params
          );
          const mapped = q.rows.map((r) => mapComplianceRow(r, todayIst));
          return {
            destinationId: route.destinationId,
            todayIst,
            ...paginateRows(mapped, limit, route.destinationId, tenantId),
          };
        }
      }
    });

    sendJson(res, 200, { ok: true, data: payload });
    return true;
  } catch (err: unknown) {
    const pgCode =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    if (pgCode === '42501') {
      sendErr(res, 403, 'FORBIDDEN', 'Database permission denied');
      return true;
    }
    const safeTag = /^[A-Z0-9_]{1,40}$/.test(pgCode) ? pgCode : 'QUERY_ERROR';
    console.warn(`[v4PendingAgencyApi] Handler failed destination=${route.destinationId} code=${safeTag}`);
    sendErr(res, 500, 'INTERNAL_ERROR', 'Unable to query pending agency resource');
    return true;
  }
}
