import { exactLegacyPaise } from './legacyMoney';
/**
 * AtithiOps V15.10 — Wave V4-09B: Reports, Analytics & Safe Exports Router
 *
 * Mounted prefix: `/api/v1/reports-exports/`
 * Routes:
 *   - GET  /api/v1/reports-exports/catalog
 *   - GET  /api/v1/reports-exports/analytics
 *   - GET  /api/v1/reports-exports/revisions
 *   - POST /api/v1/reports-exports/revisions
 *   - GET  /api/v1/reports-exports/schedules
 *   - POST /api/v1/reports-exports/schedules
 *   - GET  /api/v1/reports-exports/jobs
 *   - POST /api/v1/reports-exports/jobs
 *   - GET  /api/v1/reports-exports/download?jobId=...
 *   - POST /api/v1/reports-exports/source-events   (ADMIN-only aggregate cohort ingestion)
 *
 * Covers the 14 Analytics & Report destinations:
 *   - ADMIN  (5): admin.reports.{fill-rate, attendance-sla, dispute-ratios, scheduled-exports, board-pack}
 *   - BUYER  (7): buyer.analytics.{spend, role-mix, overtime, fill-speed, exports}, buyer.disputes.patterns, buyer.agencies.scorecards
 *   - AGENCY (2): agency.reliability.{metrics, variance}
 *
 * Security & Policy Invariants:
 *   - Verified product session required (`401 UNAUTHORIZED`).
 *   - `WORKER` strictly forbidden (`403 FORBIDDEN`) from tenant commercial analytics & exports.
 *   - Cross-surface isolation: `BUYER` restricted to `BUYER` keys; `AGENCY` restricted to `AGENCY` keys; `ADMIN` allowed tenant-wide.
 *   - Restricted DB role guard (`!rolsuper && !rolbypassrls`, 60s WeakMap cache) + fail-closed `503 DB_UNAVAILABLE`.
 *   - Opaque keyset pagination (`default=25`, `max=100`), max 90-day query window.
 *   - M3 `k >= 5` band-only suppression (`unknown != zero`) + `papaparse` `escapeFormulae: true` CSV sanitization.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import * as z from 'zod/mini';
import { STRICT_UUID_REGEX, withTenantTx, type QueryablePool } from './db';
import {
  DEFAULT_KEYSET_LIMIT,
  MAX_KEYSET_LIMIT,
  buildKeysetClause,
  encodeKeysetCursor,
  parseKeysetParams,
  type KeysetColumnSpec,
} from './keyset';
import {
  ProductApiError,
  assertSafeAuditReason,
  authenticateProductRequest,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import {
  REPORT_K_ANONYMITY_MIN,
  REPORT_SUPPRESSION_MODE,
  bucketCohortCountBand,
  containsCohortKeyPii,
  containsReportPiiOrUnsafeText,
  sanitizeReportObservations,
  type RawCohortObservation,
} from './v4ReportPrivacy';
import { generateSafeReportCsv, sanitizeCsvCellString } from './v4ReportCsv';
import { parseIsoDate } from './waveBApi';
import { TRUST_CONTROL_CHARS_REGEX } from './waveDApi';

export const V4_REPORTS_EXPORTS_PREFIX = '/api/v1/reports-exports/';
export const REPORTS_DB_ROLE_CACHE_TTL_MS = 60_000;
export const MAX_REPORT_WINDOW_DAYS = 90;
export const ANALYTICS_MAX_ROWS = 200;
export const EXPORT_MAX_ROWS = 500;

const MAX_BODY_BYTES = 32 * 1024;
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;
const SCHEDULE_REF_REGEX = /^RPT-SCH-[A-Z0-9-]{4,32}$/;
const EXPORT_REF_REGEX = /^RPT-EXP-[A-Z0-9-]{4,32}$/;
const CITY_CODE_REGEX = /^[A-Z0-9_-]{2,16}$/;
const COHORT_KEY_REGEX = /^[A-Za-z0-9_.:-]{2,64}$/;

export type ReportSurface = 'ADMIN' | 'BUYER' | 'AGENCY';
export type ReportSourceDomain =
  | 'FILL_RATE'
  | 'ATTENDANCE_SLA'
  | 'DISPUTE_RATIO'
  | 'SPEND'
  | 'ROLE_MIX'
  | 'OVERTIME'
  | 'AGENCY_SCORECARD'
  | 'RELIABILITY_VARIANCE';

export interface ReportCatalogItem {
  readonly reportKey: string;
  readonly surface: ReportSurface;
  readonly label: string;
  readonly sourceDomain: ReportSourceDomain;
}

export const V4_REPORTS_CATALOG: readonly ReportCatalogItem[] = [
  // ADMIN (5)
  {
    reportKey: 'admin.reports.fill-rate',
    surface: 'ADMIN',
    label: 'Fill-Rate Trends',
    sourceDomain: 'FILL_RATE',
  },
  {
    reportKey: 'admin.reports.attendance-sla',
    surface: 'ADMIN',
    label: 'Attendance Punctuality',
    sourceDomain: 'ATTENDANCE_SLA',
  },
  {
    reportKey: 'admin.reports.dispute-ratios',
    surface: 'ADMIN',
    label: 'Dispute Ratio Report',
    sourceDomain: 'DISPUTE_RATIO',
  },
  {
    reportKey: 'admin.reports.scheduled-exports',
    surface: 'ADMIN',
    label: 'Scheduled Exports',
    sourceDomain: 'FILL_RATE',
  },
  {
    reportKey: 'admin.reports.board-pack',
    surface: 'ADMIN',
    label: 'Executive Summary Pack',
    sourceDomain: 'ATTENDANCE_SLA',
  },
  // BUYER (7)
  {
    reportKey: 'buyer.analytics.spend',
    surface: 'BUYER',
    label: 'Spend Dashboard',
    sourceDomain: 'SPEND',
  },
  {
    reportKey: 'buyer.analytics.role-mix',
    surface: 'BUYER',
    label: 'Role Demand Mix',
    sourceDomain: 'ROLE_MIX',
  },
  {
    reportKey: 'buyer.analytics.overtime',
    surface: 'BUYER',
    label: 'Overtime Analysis',
    sourceDomain: 'OVERTIME',
  },
  {
    reportKey: 'buyer.analytics.fill-speed',
    surface: 'BUYER',
    label: 'Fill Reliability',
    sourceDomain: 'FILL_RATE',
  },
  {
    reportKey: 'buyer.analytics.exports',
    surface: 'BUYER',
    label: 'Finance Exports',
    sourceDomain: 'SPEND',
  },
  {
    reportKey: 'buyer.disputes.patterns',
    surface: 'BUYER',
    label: 'Recurring Issues',
    sourceDomain: 'DISPUTE_RATIO',
  },
  {
    reportKey: 'buyer.agencies.scorecards',
    surface: 'BUYER',
    label: 'Partner Scorecards',
    sourceDomain: 'AGENCY_SCORECARD',
  },
  // AGENCY (2)
  {
    reportKey: 'agency.reliability.metrics',
    surface: 'AGENCY',
    label: 'SLA Dashboard',
    sourceDomain: 'FILL_RATE',
  },
  {
    reportKey: 'agency.reliability.variance',
    surface: 'AGENCY',
    label: 'Variance Analysis',
    sourceDomain: 'RELIABILITY_VARIANCE',
  },
] as const;

export const REPORT_CATALOG_BY_KEY: ReadonlyMap<string, ReportCatalogItem> = new Map(
  V4_REPORTS_CATALOG.map((item) => [item.reportKey, item])
);

export interface V4ReportsExportsContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

interface ReportsPrincipal {
  userId: string;
  tenantId: string;
  role: ReportSurface;
  propertyId: string | null;
  agencyId: string | null;
}

interface RequestedOwnershipScope {
  propertyId: string | null;
  agencyId: string | null;
  invalidScope: boolean;
}

const verifiedRoleCache = new WeakMap<
  QueryablePool,
  { isSafe: boolean; checkedAtMs: number }
>();

export function clearReportsExportsRestrictedDbRoleCacheForPool(pool: QueryablePool): void {
  verifiedRoleCache.delete(pool);
}

const uuidSchema = z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v)));
const isoDateSchema = z.string().check(z.refine((v) => Boolean(parseIsoDate(v))));
const idempotencyKeySchema = z.string().check(z.refine((v) => IDEMPOTENCY_KEY_REGEX.test(v)));

const boundedSafeString = (min: number, max: number) =>
  z.string().check(
    z.minLength(min),
    z.maxLength(max),
    z.refine((v) => v.trim().length >= min && !TRUST_CONTROL_CHARS_REGEX.test(v))
  );

const revisionCreateSchema = z.strictObject({
  reportKey: z.string().check(z.refine((v) => REPORT_CATALOG_BY_KEY.has(v))),
  title: boundedSafeString(2, 120),
  windowDays: z.number().check(z.int(), z.minimum(1), z.maximum(MAX_REPORT_WINDOW_DAYS)),
  kAnonymityMin: z.optional(z.number().check(z.int(), z.minimum(5), z.maximum(50))),
  cityFilter: z.optional(z.nullable(z.string().check(z.refine((v) => CITY_CODE_REGEX.test(v))))),
  roleFilter: z.optional(z.nullable(boundedSafeString(2, 48))),
  propertyId: z.optional(z.nullable(uuidSchema)),
  property_id: z.optional(z.nullable(uuidSchema)),
  agencyId: z.optional(z.nullable(uuidSchema)),
  agency_id: z.optional(z.nullable(uuidSchema)),
  idempotencyKey: idempotencyKeySchema,
});

const scheduleCreateSchema = z.strictObject({
  scheduleRef: z.string().check(z.refine((v) => SCHEDULE_REF_REGEX.test(v))),
  reportKey: z.string().check(z.refine((v) => REPORT_CATALOG_BY_KEY.has(v))),
  cadence: z.enum(['DAILY', 'WEEKLY', 'MONTHLY']),
  exportFormat: z.enum(['CSV', 'JSON_SUMMARY']),
  windowDays: z.number().check(z.int(), z.minimum(1), z.maximum(MAX_REPORT_WINDOW_DAYS)),
  isActive: z.optional(z.boolean()),
  propertyId: z.optional(z.nullable(uuidSchema)),
  property_id: z.optional(z.nullable(uuidSchema)),
  agencyId: z.optional(z.nullable(uuidSchema)),
  agency_id: z.optional(z.nullable(uuidSchema)),
  idempotencyKey: idempotencyKeySchema,
});

const exportJobCreateSchema = z.strictObject({
  exportRef: z.optional(z.string().check(z.refine((v) => EXPORT_REF_REGEX.test(v)))),
  reportKey: z.string().check(z.refine((v) => REPORT_CATALOG_BY_KEY.has(v))),
  exportFormat: z.enum(['CSV', 'JSON_SUMMARY']),
  windowDays: z.number().check(z.int(), z.minimum(1), z.maximum(MAX_REPORT_WINDOW_DAYS)),
  cityCode: z.optional(z.nullable(z.string().check(z.refine((v) => CITY_CODE_REGEX.test(v))))),
  propertyId: z.optional(z.nullable(uuidSchema)),
  property_id: z.optional(z.nullable(uuidSchema)),
  agencyId: z.optional(z.nullable(uuidSchema)),
  agency_id: z.optional(z.nullable(uuidSchema)),
  idempotencyKey: idempotencyKeySchema,
});

const sourceEventCreateSchema = z.strictObject({
  sourceDomain: z.enum([
    'FILL_RATE',
    'ATTENDANCE_SLA',
    'DISPUTE_RATIO',
    'SPEND',
    'ROLE_MIX',
    'OVERTIME',
    'AGENCY_SCORECARD',
    'RELIABILITY_VARIANCE',
  ]),
  surface: z.enum(['ADMIN', 'BUYER', 'AGENCY']),
  metricDate: isoDateSchema,
  cityCode: z.string().check(z.refine((v) => CITY_CODE_REGEX.test(v))),
  roleTag: boundedSafeString(2, 48),
  bucketCohortKey: z.string().check(z.refine((v) => COHORT_KEY_REGEX.test(v))),
  cohortSize: z.number().check(z.int(), z.minimum(REPORT_K_ANONYMITY_MIN), z.maximum(1_000_000)),
  metricNumerator: z.optional(z.nullable(z.number().check(z.int(), z.minimum(0)))),
  metricDenominator: z.optional(z.nullable(z.number().check(z.int(), z.minimum(REPORT_K_ANONYMITY_MIN)))),
  amountPaise: z.optional(z.nullable(z.number().check(z.int(), z.minimum(0)))),
  idempotencyKey: idempotencyKeySchema,
});

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function sendErr(res: ServerResponse, status: number, code: string, error: string): void {
  sendJson(res, status, { error, code });
}

function validateSafeTextOrFail(
  raw: string,
  maxLen: number
): { ok: true; text: string } | { ok: false; code: string; error: string } {
  if (TRUST_CONTROL_CHARS_REGEX.test(raw)) {
    return { ok: false, code: 'INVALID_TEXT', error: 'Text must not contain control characters' };
  }
  let clean: string;
  try {
    clean = assertSafeAuditReason(raw);
  } catch (err) {
    if (err instanceof ProductApiError) {
      return { ok: false, code: err.code, error: err.message };
    }
    return { ok: false, code: 'NOTES_CONTAIN_PII', error: 'Text must not contain PII or unsafe links' };
  }
  if (clean.length < 2 || clean.length > maxLen) {
    return { ok: false, code: 'INVALID_TEXT', error: `Text must be 2-${maxLen} safe characters` };
  }
  if (containsReportPiiOrUnsafeText(clean)) {
    return {
      ok: false,
      code: 'NOTES_CONTAIN_PII',
      error: 'Text must not contain raw PII identifiers or exact GPS coordinates',
    };
  }
  return { ok: true, text: clean };
}

async function readJsonBody(
  req: IncomingMessage
): Promise<
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: number; code: string; error: string }
> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      req.resume();
      return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', error: 'Request body exceeds limit' };
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'Request body is required' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'Request body must be valid JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'Request body must be a JSON object' };
  }
  const proto = Object.getPrototypeOf(parsed);
  if (proto !== Object.prototype && proto !== null) {
    return { ok: false, status: 400, code: 'INVALID_JSON', error: 'Invalid JSON object prototype' };
  }
  return { ok: true, value: parsed as Record<string, unknown> };
}

async function resolveReportsPrincipal(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: V4ReportsExportsContext
): Promise<ReportsPrincipal | null> {
  if (!ctx.productApiCtx.productSessionSecret) {
    sendErr(res, 401, 'UNAUTHORIZED', 'Verified product session required');
    return null;
  }
  const auth = await authenticateProductRequest(req, ctx.productApiCtx);
  if (!auth.ok) {
    if (auth.status === 403) {
      sendErr(res, 403, auth.error, auth.reason ?? 'Cross-origin or CSRF validation failed');
      return null;
    }
    sendErr(res, 401, auth.error, auth.reason ?? 'Verified product session required');
    return null;
  }

  const role: ProductRole = auth.claims.role;
  if (role !== 'ADMIN' && role !== 'BUYER' && role !== 'AGENCY') {
    sendErr(
      res,
      403,
      'FORBIDDEN',
      'Reports & analytics exports are restricted to ADMIN, BUYER, or AGENCY roles'
    );
    return null;
  }

  const user = await ctx.productApiCtx.repository.getUserById(auth.claims.tenantId, auth.claims.sub);
  if (!user || !user.active || user.role !== role) {
    sendErr(res, 403, 'FORBIDDEN', 'Account is missing, inactive, or role-mismatched');
    return null;
  }

  const propertyId =
    role === 'BUYER' ? (user.propertyId ? user.propertyId.trim().toLowerCase() : null) : null;
  const agencyId = role === 'AGENCY' ? user.id.trim().toLowerCase() : null;

  return {
    userId: auth.claims.sub.toLowerCase(),
    tenantId: auth.claims.tenantId.toLowerCase(),
    role,
    propertyId,
    agencyId,
  };
}

function extractOwnershipScopeFromUrl(searchParams: URLSearchParams): RequestedOwnershipScope {
  const rawPropCamel = searchParams.get('propertyId');
  const rawPropSnake = searchParams.get('property_id');
  const rawAgencyCamel = searchParams.get('agencyId');
  const rawAgencySnake = searchParams.get('agency_id');

  const propCamel = rawPropCamel !== null ? rawPropCamel.trim().toLowerCase() : null;
  const propSnake = rawPropSnake !== null ? rawPropSnake.trim().toLowerCase() : null;
  const agencyCamel = rawAgencyCamel !== null ? rawAgencyCamel.trim().toLowerCase() : null;
  const agencySnake = rawAgencySnake !== null ? rawAgencySnake.trim().toLowerCase() : null;

  const propMismatch =
    propCamel !== null && propSnake !== null && propCamel !== '' && propSnake !== '' && propCamel !== propSnake;
  const agencyMismatch =
    agencyCamel !== null &&
    agencySnake !== null &&
    agencyCamel !== '' &&
    agencySnake !== '' &&
    agencyCamel !== agencySnake;

  const propertyId = propCamel || propSnake || null;
  const agencyId = agencyCamel || agencySnake || null;

  return {
    propertyId: propertyId && propertyId !== '' ? propertyId : null,
    agencyId: agencyId && agencyId !== '' ? agencyId : null,
    invalidScope:
      propMismatch ||
      agencyMismatch ||
      (rawPropCamel !== null && rawPropCamel.trim() === '') ||
      (rawPropSnake !== null && rawPropSnake.trim() === '') ||
      (rawAgencyCamel !== null && rawAgencyCamel.trim() === '') ||
      (rawAgencySnake !== null && rawAgencySnake.trim() === ''),
  };
}

function extractOwnershipScopeFromBody(
  body: Record<string, unknown>,
  urlScope?: RequestedOwnershipScope
): RequestedOwnershipScope {
  const rawProp = body.propertyId !== undefined ? body.propertyId : body.property_id;
  const rawAgency = body.agencyId !== undefined ? body.agencyId : body.agency_id;

  const invalidType =
    (rawProp !== undefined && rawProp !== null && typeof rawProp !== 'string') ||
    (rawAgency !== undefined && rawAgency !== null && typeof rawAgency !== 'string');

  const bodyProp = typeof rawProp === 'string' ? rawProp.trim().toLowerCase() : null;
  const bodyAgency = typeof rawAgency === 'string' ? rawAgency.trim().toLowerCase() : null;

  const mergedProp = bodyProp || urlScope?.propertyId || null;
  const mergedAgency = bodyAgency || urlScope?.agencyId || null;

  const conflict =
    Boolean(bodyProp && urlScope?.propertyId && bodyProp !== urlScope.propertyId) ||
    Boolean(bodyAgency && urlScope?.agencyId && bodyAgency !== urlScope.agencyId) ||
    (rawProp !== undefined && rawProp !== null && bodyProp === '') ||
    (rawAgency !== undefined && rawAgency !== null && bodyAgency === '');

  return {
    propertyId: mergedProp,
    agencyId: mergedAgency,
    invalidScope: Boolean(urlScope?.invalidScope || invalidType || conflict),
  };
}

const SCOPED_PROP_TAG_RE = /(?:^|[_:])prop(?:erty)?[:_-]([0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:$|[_:])/i;
const SCOPED_AGENCY_TAG_RE = /(?:^|[_:])agency[:_-]([0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:$|[_:])/i;

function filterSourceEventsByOwnerScope<T extends { bucket_cohort_key: string }>(
  principal: ReportsPrincipal,
  rows: readonly T[]
): T[] {
  if (principal.role === 'ADMIN') {
    return [...rows];
  }
  return rows.filter((row) => {
    const key = row.bucket_cohort_key ?? '';
    const propTag = SCOPED_PROP_TAG_RE.exec(key)?.[1]?.toLowerCase() ?? null;
    const agencyTag = SCOPED_AGENCY_TAG_RE.exec(key)?.[1]?.toLowerCase() ?? null;
    if (principal.role === 'BUYER') {
      if (agencyTag !== null) return false;
      // PACK-W54: fail closed — an untagged row (or a row tagged for another
      // property) is never visible to a BUYER scope.
      if (!propTag || !principal.propertyId || propTag !== principal.propertyId.toLowerCase()) {
        return false;
      }
      return true;
    }
    if (principal.role === 'AGENCY') {
      if (propTag !== null) return false;
      // PACK-W54: fail closed — an untagged row (or a row tagged for another
      // agency) is never visible to an AGENCY scope.
      if (!agencyTag || !principal.agencyId || agencyTag !== principal.agencyId.toLowerCase()) {
        return false;
      }
      return true;
    }
    return false;
  });
}

function assertSurfacePermission(
  principal: ReportsPrincipal,
  requestedSurface: ReportSurface,
  requestedScope?: RequestedOwnershipScope
): { ok: true } | { ok: false; error: string } {
  if (principal.role === 'ADMIN') {
    return { ok: true };
  }
  if (principal.role !== requestedSurface) {
    return {
      ok: false,
      error: `${principal.role} role cannot access ${requestedSurface} reports or exports`,
    };
  }
  if (requestedScope?.invalidScope) {
    return {
      ok: false,
      error: 'Invalid or conflicting ownership scope selector',
    };
  }
  if (principal.role === 'BUYER') {
    if (!principal.propertyId) {
      return {
        ok: false,
        error: 'BUYER role requires an assigned property_id to access analytics or exports',
      };
    }
    if (requestedScope?.agencyId) {
      return {
        ok: false,
        error: 'BUYER cannot access agency-scoped analytics or exports',
      };
    }
    if (
      requestedScope?.propertyId &&
      requestedScope.propertyId.toLowerCase() !== principal.propertyId.toLowerCase()
    ) {
      return {
        ok: false,
        error: 'BUYER cannot access analytics or exports for a property_id they do not own',
      };
    }
  }
  if (principal.role === 'AGENCY') {
    if (!principal.agencyId) {
      return {
        ok: false,
        error: 'AGENCY role requires an active agency identity to access analytics or exports',
      };
    }
    if (requestedScope?.propertyId) {
      return {
        ok: false,
        error: 'AGENCY cannot access property-scoped analytics or exports',
      };
    }
    if (
      requestedScope?.agencyId &&
      requestedScope.agencyId.toLowerCase() !== principal.agencyId.toLowerCase()
    ) {
      return {
        ok: false,
        error: 'AGENCY cannot access analytics or exports owned by another agency',
      };
    }
  }
  return { ok: true };
}

async function ensureRestrictedDbRole(
  pool: QueryablePool | null,
  res: ServerResponse
): Promise<QueryablePool | null> {
  if (!pool) {
    sendErr(
      res,
      503,
      'DB_UNAVAILABLE',
      'Reports PostgreSQL persistence is unavailable in this runtime environment'
    );
    return null;
  }
  const now = Date.now();
  const cached = verifiedRoleCache.get(pool);
  if (cached && now - cached.checkedAtMs < REPORTS_DB_ROLE_CACHE_TTL_MS) {
    if (!cached.isSafe) {
      sendErr(
        res,
        503,
        'DB_ROLE_UNSAFE',
        'Database connection role must not possess superuser or BYPASSRLS privileges'
      );
      return null;
    }
    return pool;
  }

  try {
    const q = await pool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user LIMIT 1'
    );
    const row = q.rows[0];
    const isSafe = Boolean(row && !row.rolsuper && !row.rolbypassrls);
    verifiedRoleCache.set(pool, { isSafe, checkedAtMs: now });
    if (!isSafe) {
      sendErr(
        res,
        503,
        'DB_ROLE_UNSAFE',
        'Database connection role must not possess superuser or BYPASSRLS privileges'
      );
      return null;
    }
    return pool;
  } catch {
    sendErr(
      res,
      503,
      'DB_UNAVAILABLE',
      'Reports PostgreSQL role verification failed'
    );
    return null;
  }
}

function parseWindowDays(raw: string | null): { ok: true; windowDays: number } | { ok: false } {
  if (raw === null || raw.trim() === '') return { ok: true, windowDays: 30 };
  if (!/^\d+$/.test(raw.trim())) return { ok: false };
  const n = Number(raw.trim());
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_REPORT_WINDOW_DAYS) {
    return { ok: false };
  }
  return { ok: true, windowDays: n };
}

function parseSurfaceQuery(
  raw: string | null,
  principal: ReportsPrincipal,
  requestedScope?: RequestedOwnershipScope
): { ok: true; surface: ReportSurface } | { ok: false; status: number; code: string; error: string } {
  const normalized = (raw ?? '').trim().toUpperCase();
  const targetSurface: ReportSurface = normalized
    ? normalized === 'ADMIN' || normalized === 'BUYER' || normalized === 'AGENCY'
      ? normalized
      : (null as never)
    : principal.role;
  if (!targetSurface) {
    return { ok: false, status: 400, code: 'INVALID_SURFACE', error: 'Invalid surface filter' };
  }
  const perm = assertSurfacePermission(principal, targetSurface, requestedScope);
  if (!perm.ok) {
    return { ok: false, status: 403, code: 'FORBIDDEN', error: perm.error };
  }
  return { ok: true, surface: targetSurface };
}

function handlePgError(err: unknown, res: ServerResponse): void {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  if (code === '23505') {
    sendErr(res, 409, 'DUPLICATE_IDEMPOTENCY', 'Duplicate idempotency key or revision number');
    return;
  }
  if (code === '22007') {
    sendErr(res, 400, 'INVALID_CURSOR', 'Invalid pagination cursor');
    return;
  }
  if (code === '23503' || code === '23514') {
    sendErr(res, 400, 'CONSTRAINT_VIOLATION', 'Record failed schema constraint validation');
    return;
  }
  sendErr(res, 503, 'DB_UNAVAILABLE', 'Database transaction failed');
}

const KEYSET_CREATED_ID: Readonly<Record<string, KeysetColumnSpec>> = {
  createdAt: { sqlExpr: 'created_at', pgType: 'timestamptz', defaultDir: 'desc' },
};

function generateExportRef(): string {
  const suffix = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `RPT-EXP-${suffix}`;
}

export async function handleV4ReportsExportsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: V4ReportsExportsContext
): Promise<boolean> {
  const rawUrl = req.url ?? '';
  const url = new URL(rawUrl, 'http://127.0.0.1');
  if (!url.pathname.startsWith(V4_REPORTS_EXPORTS_PREFIX)) {
    return false;
  }

  const subPath = url.pathname.slice(V4_REPORTS_EXPORTS_PREFIX.length).replace(/\/+$/, '');
  const method = (req.method ?? 'GET').toUpperCase();

  // Always authenticate BEFORE any DB query
  const principal = await resolveReportsPrincipal(req, res, ctx);
  if (!principal) {
    return true;
  }

  // --------------------------------------------------------------------------
  // 1. GET /catalog (role-scoped report catalog + M3 privacy contract)
  // --------------------------------------------------------------------------
  if (subPath === 'catalog' && method === 'GET') {
    const reqScope = extractOwnershipScopeFromUrl(url.searchParams);
    const surfaceRes = parseSurfaceQuery(url.searchParams.get('surface'), principal, reqScope);
    if (!surfaceRes.ok) {
      sendErr(res, surfaceRes.status, surfaceRes.code, surfaceRes.error);
      return true;
    }
    const items = V4_REPORTS_CATALOG.filter((item) => item.surface === surfaceRes.surface);
    sendJson(res, 200, {
      status: 'CATALOG_READY',
      surface: surfaceRes.surface,
      role: principal.role,
      policy: {
        kAnonymityMin: REPORT_K_ANONYMITY_MIN,
        suppressionMode: REPORT_SUPPRESSION_MODE,
        unknownIsNotZero: true,
        maxWindowDays: MAX_REPORT_WINDOW_DAYS,
        workerFeePaise: 0,
      },
      reports: items,
    });
    return true;
  }

  // All data endpoints require restricted non-superuser PG16 pool
  const pool = await ensureRestrictedDbRole(ctx.pool, res);
  if (!pool) {
    return true;
  }

  // --------------------------------------------------------------------------
  // 2. GET /analytics?reportKey=...&windowDays=30&cityCode=...
  // --------------------------------------------------------------------------
  if (subPath === 'analytics' && method === 'GET') {
    const reqScope = extractOwnershipScopeFromUrl(url.searchParams);
    const reportKey = (url.searchParams.get('reportKey') ?? '').trim();
    const spec = REPORT_CATALOG_BY_KEY.get(reportKey);
    if (!spec) {
      sendErr(res, 400, 'INVALID_REPORT_KEY', 'Unknown reportKey requested');
      return true;
    }
    const perm = assertSurfacePermission(principal, spec.surface, reqScope);
    if (!perm.ok) {
      sendErr(res, 403, 'FORBIDDEN', perm.error);
      return true;
    }
    const winRes = parseWindowDays(url.searchParams.get('windowDays'));
    if (!winRes.ok) {
      sendErr(
        res,
        400,
        'INVALID_WINDOW_DAYS',
        `windowDays must be an integer between 1 and ${MAX_REPORT_WINDOW_DAYS}`
      );
      return true;
    }
    const rawCity = url.searchParams.get('cityCode')?.trim().toUpperCase() ?? null;
    if (rawCity && !CITY_CODE_REGEX.test(rawCity)) {
      sendErr(res, 400, 'INVALID_CITY_CODE', 'Invalid cityCode parameter');
      return true;
    }

    try {
      const rows = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const result = await client.query<{
            bucket_cohort_key: string;
            metric_date: string;
            city_code: string;
            role_tag: string;
            cohort_size: number;
            metric_numerator: string | null;
            metric_denominator: string | null;
            amount_paise: string | null;
          }>(
            `SELECT bucket_cohort_key,
                    to_char(metric_date, 'YYYY-MM-DD') AS metric_date,
                    city_code,
                    role_tag,
                    cohort_size,
                    metric_numerator,
                    metric_denominator,
                    amount_paise
               FROM atithi_product_v1.report_source_events
              WHERE tenant_id = $1::uuid
                AND source_domain = $2
                AND surface = $3
                AND metric_date >= ((now() AT TIME ZONE 'Asia/Kolkata')::date - ($4::int - 1))
                AND ($5::text IS NULL OR city_code = $5)
              ORDER BY metric_date DESC, created_at DESC, id DESC
              LIMIT ${ANALYTICS_MAX_ROWS + 1}`,
            [principal.tenantId, spec.sourceDomain, spec.surface, winRes.windowDays, rawCity]
          );
          return result.rows;
        }
      );

      const scopedRows = filterSourceEventsByOwnerScope(principal, rows);
      const truncated = scopedRows.length > ANALYTICS_MAX_ROWS;
      const boundedRows = truncated ? scopedRows.slice(0, ANALYTICS_MAX_ROWS) : scopedRows;

      const observations: RawCohortObservation[] = boundedRows.map((r) => ({
        bucketKey: r.bucket_cohort_key,
        metricDate: r.metric_date,
        cityCode: r.city_code,
        roleTag: r.role_tag,
        cohortSize: typeof r.cohort_size === 'number' ? r.cohort_size : Number(r.cohort_size),
        metricNumerator: r.metric_numerator === null ? null : Number(r.metric_numerator),
        metricDenominator: r.metric_denominator === null ? null : Number(r.metric_denominator),
        amountPaise: r.amount_paise === null ? null : exactLegacyPaise(r.amount_paise),
      }));

      const sanitized = sanitizeReportObservations(observations, REPORT_K_ANONYMITY_MIN);

      sendJson(res, 200, {
        status: 'LIVE_PG16',
        reportKey: spec.reportKey,
        surface: spec.surface,
        sourceDomain: spec.sourceDomain,
        windowDays: winRes.windowDays,
        kMin: sanitized.kMin,
        suppressionMode: REPORT_SUPPRESSION_MODE,
        unknownIsNotZero: true,
        truncated,
        buckets: sanitized.buckets,
      });
    } catch (err) {
      handlePgError(err, res);
    }
    return true;
  }

  // --------------------------------------------------------------------------
  // 3. GET /revisions & POST /revisions
  // --------------------------------------------------------------------------
  if (subPath === 'revisions' && method === 'GET') {
    const reqScope = extractOwnershipScopeFromUrl(url.searchParams);
    const surfaceRes = parseSurfaceQuery(url.searchParams.get('surface'), principal, reqScope);
    if (!surfaceRes.ok) {
      sendErr(res, surfaceRes.status, surfaceRes.code, surfaceRes.error);
      return true;
    }
    const keysetRes = parseKeysetParams(url.searchParams, KEYSET_CREATED_ID, 'createdAt');
    if (!keysetRes.ok) {
      sendErr(res, 400, keysetRes.code, keysetRes.error);
      return true;
    }

    const reportKeyFilter = url.searchParams.get('reportKey')?.trim() || null;
    if (reportKeyFilter) {
      const cat = REPORT_CATALOG_BY_KEY.get(reportKeyFilter);
      if (!cat) {
        sendErr(res, 400, 'INVALID_REPORT_KEY', 'Unknown reportKey filter');
        return true;
      }
      const perm = assertSurfacePermission(principal, cat.surface, reqScope);
      if (!perm.ok) {
        sendErr(res, 403, 'FORBIDDEN', perm.error);
        return true;
      }
    }

    const ownerUserFilter = principal.role === 'ADMIN' ? null : principal.userId;
    const clause = buildKeysetClause(keysetRes.params, 'id', 5);
    const limitPlusOne = Math.min(MAX_KEYSET_LIMIT, Math.max(1, keysetRes.params.limit || DEFAULT_KEYSET_LIMIT)) + 1;

    try {
      const rows = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const result = await client.query<{
            id: string;
            report_key: string;
            surface: ReportSurface;
            revision_no: number;
            title: string;
            scope_role: ReportSurface;
            window_days: number;
            k_anonymity_min: number;
            suppression_mode: string;
            filter_summary: Record<string, unknown>;
            created_at: string;
          }>(
            `SELECT id, report_key, surface, revision_no, title, scope_role, window_days,
                    k_anonymity_min, suppression_mode, filter_summary, created_at::text AS created_at
               FROM atithi_product_v1.saved_report_revisions
              WHERE tenant_id = $1::uuid
                AND surface = $2
                AND ($3::text IS NULL OR report_key = $3)
                AND ($4::uuid IS NULL OR created_by_user_id = $4::uuid)
                AND (${clause.predicateSql})
              ${clause.orderBySql}
              LIMIT ${limitPlusOne}`,
            [principal.tenantId, surfaceRes.surface, reportKeyFilter, ownerUserFilter, ...clause.values]
          );
          return result.rows;
        }
      );

      const pageLimit = Math.min(MAX_KEYSET_LIMIT, Math.max(1, keysetRes.params.limit));
      const hasMore = rows.length > pageLimit;
      const sliced = hasMore ? rows.slice(0, pageLimit) : rows;
      const last = sliced[sliced.length - 1];
      const nextCursor =
        hasMore && last ? encodeKeysetCursor('createdAt', last.created_at, last.id) : null;

      sendJson(res, 200, {
        status: 'LIVE_PG16',
        surface: surfaceRes.surface,
        items: sliced.map((r) => ({
          id: r.id,
          reportKey: r.report_key,
          surface: r.surface,
          revisionNo: r.revision_no,
          title: r.title,
          scopeRole: r.scope_role,
          windowDays: r.window_days,
          kAnonymityMin: r.k_anonymity_min,
          suppressionMode: r.suppression_mode,
          filterSummary: r.filter_summary,
          createdAt: r.created_at,
        })),
        nextCursor,
        limit: pageLimit,
      });
    } catch (err) {
      handlePgError(err, res);
    }
    return true;
  }

  if (subPath === 'revisions' && method === 'POST') {
    const urlScope = extractOwnershipScopeFromUrl(url.searchParams);
    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }
    const reqScope = extractOwnershipScopeFromBody(bodyRes.value, urlScope);
    const parsed = revisionCreateSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      if (reqScope.propertyId || reqScope.agencyId || reqScope.invalidScope) {
        const earlyPerm = assertSurfacePermission(principal, principal.role, reqScope);
        if (!earlyPerm.ok) {
          sendErr(res, 403, 'FORBIDDEN', earlyPerm.error);
          return true;
        }
      }
      sendErr(res, 400, 'VALIDATION_ERROR', 'Invalid saved report revision payload');
      return true;
    }
    const spec = REPORT_CATALOG_BY_KEY.get(parsed.data.reportKey)!;
    const perm = assertSurfacePermission(principal, spec.surface, reqScope);
    if (!perm.ok) {
      sendErr(res, 403, 'FORBIDDEN', perm.error);
      return true;
    }
    const safeTitle = validateSafeTextOrFail(parsed.data.title, 120);
    if (!safeTitle.ok) {
      sendErr(res, 400, safeTitle.code, safeTitle.error);
      return true;
    }
    if (parsed.data.roleFilter) {
      const safeRole = validateSafeTextOrFail(parsed.data.roleFilter, 48);
      if (!safeRole.ok) {
        sendErr(res, 400, safeRole.code, safeRole.error);
        return true;
      }
    }

    const filterSummary = {
      ...(parsed.data.cityFilter ? { cityFilter: parsed.data.cityFilter } : {}),
      ...(parsed.data.roleFilter ? { roleFilter: parsed.data.roleFilter.trim() } : {}),
    };

    try {
      const created = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          // P1 3B: serialize revision numbering per tenant+entity before MAX()+1.
          await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
            `saved-report-revision|${principal.tenantId}|${spec.reportKey}|${principal.userId}`,
          ]);
          const seqRes = await client.query<{ next_rev: number }>(
            `SELECT COALESCE(MAX(revision_no), 0) + 1 AS next_rev
               FROM atithi_product_v1.saved_report_revisions
              WHERE tenant_id = $1::uuid
                AND report_key = $2
                AND created_by_user_id = $3::uuid`,
            [principal.tenantId, spec.reportKey, principal.userId]
          );
          const nextRev = Number(seqRes.rows[0]?.next_rev ?? 1);
          const ins = await client.query<{
            id: string;
            revision_no: number;
            created_at: string;
          }>(
            `INSERT INTO atithi_product_v1.saved_report_revisions (
                tenant_id, report_key, surface, revision_no, title, scope_role,
                window_days, k_anonymity_min, suppression_mode, filter_summary,
                created_by_user_id, idempotency_key
              ) VALUES (
                $1::uuid, $2, $3, $4, $5, $3, $6, $7, 'BAND_ONLY', $8::jsonb, $9::uuid, $10
              )
              RETURNING id, revision_no, created_at::text AS created_at`,
            [
              principal.tenantId,
              spec.reportKey,
              spec.surface,
              nextRev,
              safeTitle.text,
              parsed.data.windowDays,
              Math.max(REPORT_K_ANONYMITY_MIN, parsed.data.kAnonymityMin ?? REPORT_K_ANONYMITY_MIN),
              JSON.stringify(filterSummary),
              principal.userId,
              parsed.data.idempotencyKey,
            ]
          );
          return ins.rows[0];
        }
      );

      sendJson(res, 201, {
        status: 'CREATED',
        revision: {
          id: created.id,
          reportKey: spec.reportKey,
          surface: spec.surface,
          revisionNo: created.revision_no,
          title: safeTitle.text,
          windowDays: parsed.data.windowDays,
          kAnonymityMin: Math.max(
            REPORT_K_ANONYMITY_MIN,
            parsed.data.kAnonymityMin ?? REPORT_K_ANONYMITY_MIN
          ),
          suppressionMode: REPORT_SUPPRESSION_MODE,
          filterSummary,
          createdAt: created.created_at,
        },
      });
    } catch (err) {
      handlePgError(err, res);
    }
    return true;
  }

  // --------------------------------------------------------------------------
  // 4. GET /schedules & POST /schedules
  // --------------------------------------------------------------------------
  if (subPath === 'schedules' && method === 'GET') {
    const reqScope = extractOwnershipScopeFromUrl(url.searchParams);
    const surfaceRes = parseSurfaceQuery(url.searchParams.get('surface'), principal, reqScope);
    if (!surfaceRes.ok) {
      sendErr(res, surfaceRes.status, surfaceRes.code, surfaceRes.error);
      return true;
    }
    const keysetRes = parseKeysetParams(url.searchParams, KEYSET_CREATED_ID, 'createdAt');
    if (!keysetRes.ok) {
      sendErr(res, 400, keysetRes.code, keysetRes.error);
      return true;
    }

    const ownerUserFilter = principal.role === 'ADMIN' ? null : principal.userId;
    const clause = buildKeysetClause(keysetRes.params, 'id', 4);
    const limitPlusOne = Math.min(MAX_KEYSET_LIMIT, Math.max(1, keysetRes.params.limit || DEFAULT_KEYSET_LIMIT)) + 1;

    try {
      const rows = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const result = await client.query<{
            id: string;
            schedule_ref: string;
            report_key: string;
            surface: ReportSurface;
            cadence: string;
            export_format: string;
            window_days: number;
            k_anonymity_min: number;
            is_active: boolean;
            revision_no: number;
            created_at: string;
          }>(
            `SELECT id, schedule_ref, report_key, surface, cadence, export_format,
                    window_days, k_anonymity_min, is_active, revision_no, created_at::text AS created_at
               FROM atithi_product_v1.report_schedule_revisions
              WHERE tenant_id = $1::uuid
                AND surface = $2
                AND ($3::uuid IS NULL OR created_by_user_id = $3::uuid)
                AND (${clause.predicateSql})
              ${clause.orderBySql}
              LIMIT ${limitPlusOne}`,
            [principal.tenantId, surfaceRes.surface, ownerUserFilter, ...clause.values]
          );
          return result.rows;
        }
      );

      const pageLimit = Math.min(MAX_KEYSET_LIMIT, Math.max(1, keysetRes.params.limit));
      const hasMore = rows.length > pageLimit;
      const sliced = hasMore ? rows.slice(0, pageLimit) : rows;
      const last = sliced[sliced.length - 1];
      const nextCursor =
        hasMore && last ? encodeKeysetCursor('createdAt', last.created_at, last.id) : null;

      sendJson(res, 200, {
        status: 'LIVE_PG16',
        surface: surfaceRes.surface,
        items: sliced.map((r) => ({
          id: r.id,
          scheduleRef: r.schedule_ref,
          reportKey: r.report_key,
          surface: r.surface,
          cadence: r.cadence,
          exportFormat: r.export_format,
          windowDays: r.window_days,
          kAnonymityMin: r.k_anonymity_min,
          isActive: r.is_active,
          revisionNo: r.revision_no,
          createdAt: r.created_at,
        })),
        nextCursor,
        limit: pageLimit,
      });
    } catch (err) {
      handlePgError(err, res);
    }
    return true;
  }

  if (subPath === 'schedules' && method === 'POST') {
    const urlScope = extractOwnershipScopeFromUrl(url.searchParams);
    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }
    const reqScope = extractOwnershipScopeFromBody(bodyRes.value, urlScope);
    const parsed = scheduleCreateSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      if (reqScope.propertyId || reqScope.agencyId || reqScope.invalidScope) {
        const earlyPerm = assertSurfacePermission(principal, principal.role, reqScope);
        if (!earlyPerm.ok) {
          sendErr(res, 403, 'FORBIDDEN', earlyPerm.error);
          return true;
        }
      }
      sendErr(res, 400, 'VALIDATION_ERROR', 'Invalid report schedule payload');
      return true;
    }
    const spec = REPORT_CATALOG_BY_KEY.get(parsed.data.reportKey)!;
    const perm = assertSurfacePermission(principal, spec.surface, reqScope);
    if (!perm.ok) {
      sendErr(res, 403, 'FORBIDDEN', perm.error);
      return true;
    }

    try {
      const created = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          // P1 3B: serialize schedule revision numbering per tenant+entity before MAX()+1.
          await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
            `report-schedule-revision|${principal.tenantId}|${parsed.data.scheduleRef}`,
          ]);
          const seqRes = await client.query<{ next_rev: number; owner_user_id?: string | null }>(
            `SELECT COALESCE(MAX(revision_no), 0) + 1 AS next_rev,
                    MIN(created_by_user_id::text) AS owner_user_id
               FROM atithi_product_v1.report_schedule_revisions
              WHERE tenant_id = $1::uuid
                AND schedule_ref = $2`,
            [principal.tenantId, parsed.data.scheduleRef]
          );
          const ownerUserId = seqRes.rows[0]?.owner_user_id?.toLowerCase() ?? null;
          if (principal.role !== 'ADMIN' && ownerUserId && ownerUserId !== principal.userId) {
            return { forbidden: true as const };
          }
          const nextRev = Number(seqRes.rows[0]?.next_rev ?? 1);
          const ins = await client.query<{ id: string; revision_no: number; created_at: string }>(
            `INSERT INTO atithi_product_v1.report_schedule_revisions (
                tenant_id, schedule_ref, report_key, surface, cadence, export_format,
                window_days, k_anonymity_min, is_active, revision_no, created_by_user_id, idempotency_key
              ) VALUES (
                $1::uuid, $2, $3, $4, $5, $6, $7, 5, $8, $9, $10::uuid, $11
              )
              RETURNING id, revision_no, created_at::text AS created_at`,
            [
              principal.tenantId,
              parsed.data.scheduleRef,
              spec.reportKey,
              spec.surface,
              parsed.data.cadence,
              parsed.data.exportFormat,
              parsed.data.windowDays,
              parsed.data.isActive ?? true,
              nextRev,
              principal.userId,
              parsed.data.idempotencyKey,
            ]
          );
          return { forbidden: false as const, row: ins.rows[0] };
        }
      );

      if (created.forbidden) {
        sendErr(res, 403, 'FORBIDDEN', 'Schedule reference belongs to another owner');
        return true;
      }

      sendJson(res, 201, {
        status: 'CREATED',
        schedule: {
          id: created.row.id,
          scheduleRef: parsed.data.scheduleRef,
          reportKey: spec.reportKey,
          surface: spec.surface,
          cadence: parsed.data.cadence,
          exportFormat: parsed.data.exportFormat,
          windowDays: parsed.data.windowDays,
          kAnonymityMin: REPORT_K_ANONYMITY_MIN,
          isActive: parsed.data.isActive ?? true,
          revisionNo: created.row.revision_no,
          createdAt: created.row.created_at,
        },
      });
    } catch (err) {
      handlePgError(err, res);
    }
    return true;
  }

  // --------------------------------------------------------------------------
  // 5. GET /jobs & POST /jobs (creates job + M3 band CSV with escapeFormulae:true)
  // --------------------------------------------------------------------------
  if (subPath === 'jobs' && method === 'GET') {
    const reqScope = extractOwnershipScopeFromUrl(url.searchParams);
    const surfaceRes = parseSurfaceQuery(url.searchParams.get('surface'), principal, reqScope);
    if (!surfaceRes.ok) {
      sendErr(res, surfaceRes.status, surfaceRes.code, surfaceRes.error);
      return true;
    }
    const keysetRes = parseKeysetParams(url.searchParams, KEYSET_CREATED_ID, 'createdAt');
    if (!keysetRes.ok) {
      sendErr(res, 400, keysetRes.code, keysetRes.error);
      return true;
    }
    const ownerUserFilter = principal.role === 'ADMIN' ? null : principal.userId;
    const clause = buildKeysetClause(keysetRes.params, 'id', 4);
    const limitPlusOne = Math.min(MAX_KEYSET_LIMIT, Math.max(1, keysetRes.params.limit || DEFAULT_KEYSET_LIMIT)) + 1;

    try {
      const rows = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const result = await client.query<{
            id: string;
            export_ref: string;
            report_key: string;
            surface: ReportSurface;
            export_format: string;
            window_days: number;
            k_anonymity_min: number;
            suppression_mode: string;
            row_count: number;
            digest_sha256: string;
            created_at: string;
          }>(
            `SELECT id, export_ref, report_key, surface, export_format, window_days,
                    k_anonymity_min, suppression_mode, row_count,
                    digest_sha256, created_at::text AS created_at
               FROM atithi_product_v1.report_export_jobs
              WHERE tenant_id = $1::uuid
                AND surface = $2
                AND ($3::uuid IS NULL OR requested_by_user_id = $3::uuid)
                AND (${clause.predicateSql})
              ${clause.orderBySql}
              LIMIT ${limitPlusOne}`,
            [principal.tenantId, surfaceRes.surface, ownerUserFilter, ...clause.values]
          );
          return result.rows;
        }
      );

      const pageLimit = Math.min(MAX_KEYSET_LIMIT, Math.max(1, keysetRes.params.limit));
      const hasMore = rows.length > pageLimit;
      const sliced = hasMore ? rows.slice(0, pageLimit) : rows;
      const last = sliced[sliced.length - 1];
      const nextCursor =
        hasMore && last ? encodeKeysetCursor('createdAt', last.created_at, last.id) : null;

      sendJson(res, 200, {
        status: 'LIVE_PG16',
        surface: surfaceRes.surface,
        items: sliced.map((r) => ({
          id: r.id,
          exportRef: r.export_ref,
          reportKey: r.report_key,
          surface: r.surface,
          exportFormat: r.export_format,
          windowDays: r.window_days,
          kAnonymityMin: r.k_anonymity_min,
          suppressionMode: r.suppression_mode,
          rowCount: r.row_count,
          digestSha256: r.digest_sha256,
          createdAt: r.created_at,
        })),
        nextCursor,
        limit: pageLimit,
      });
    } catch (err) {
      handlePgError(err, res);
    }
    return true;
  }

  if (subPath === 'jobs' && method === 'POST') {
    const urlScope = extractOwnershipScopeFromUrl(url.searchParams);
    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }
    const reqScope = extractOwnershipScopeFromBody(bodyRes.value, urlScope);
    const parsed = exportJobCreateSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      if (reqScope.propertyId || reqScope.agencyId || reqScope.invalidScope) {
        const earlyPerm = assertSurfacePermission(principal, principal.role, reqScope);
        if (!earlyPerm.ok) {
          sendErr(res, 403, 'FORBIDDEN', earlyPerm.error);
          return true;
        }
      }
      sendErr(res, 400, 'VALIDATION_ERROR', 'Invalid report export job payload');
      return true;
    }
    const spec = REPORT_CATALOG_BY_KEY.get(parsed.data.reportKey)!;
    const perm = assertSurfacePermission(principal, spec.surface, reqScope);
    if (!perm.ok) {
      sendErr(res, 403, 'FORBIDDEN', perm.error);
      return true;
    }
    const exportRef = parsed.data.exportRef ?? generateExportRef();

    try {
      const outcome = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const srcRes = await client.query<{
            bucket_cohort_key: string;
            metric_date: string;
            city_code: string;
            role_tag: string;
            cohort_size: number;
            metric_numerator: string | null;
            metric_denominator: string | null;
            amount_paise: string | null;
          }>(
            `SELECT bucket_cohort_key,
                    to_char(metric_date, 'YYYY-MM-DD') AS metric_date,
                    city_code,
                    role_tag,
                    cohort_size,
                    metric_numerator,
                    metric_denominator,
                    amount_paise
               FROM atithi_product_v1.report_source_events
              WHERE tenant_id = $1::uuid
                AND source_domain = $2
                AND surface = $3
                AND metric_date >= ((now() AT TIME ZONE 'Asia/Kolkata')::date - ($4::int - 1))
                AND ($5::text IS NULL OR city_code = $5)
              ORDER BY metric_date DESC, created_at DESC, id DESC
              LIMIT ${EXPORT_MAX_ROWS + 1}`,
            [
              principal.tenantId,
              spec.sourceDomain,
              spec.surface,
              parsed.data.windowDays,
              parsed.data.cityCode ?? null,
            ]
          );

          const scopedRows = filterSourceEventsByOwnerScope(principal, srcRes.rows);
          const truncated = scopedRows.length > EXPORT_MAX_ROWS;
          const boundedRows = truncated ? scopedRows.slice(0, EXPORT_MAX_ROWS) : scopedRows;

          const observations: RawCohortObservation[] = boundedRows.map((r) => ({
            bucketKey: r.bucket_cohort_key,
            metricDate: r.metric_date,
            cityCode: r.city_code,
            roleTag: r.role_tag,
            cohortSize: typeof r.cohort_size === 'number' ? r.cohort_size : Number(r.cohort_size),
            metricNumerator: r.metric_numerator === null ? null : Number(r.metric_numerator),
            metricDenominator: r.metric_denominator === null ? null : Number(r.metric_denominator),
            amountPaise: r.amount_paise === null ? null : exactLegacyPaise(r.amount_paise),
          }));

          const sanitized = sanitizeReportObservations(observations, REPORT_K_ANONYMITY_MIN);
          const csvPayload = generateSafeReportCsv({
            reportKey: spec.reportKey,
            surface: spec.surface,
            buckets: sanitized.buckets,
            suppressedBucketCount: sanitized.suppressedBucketCount,
            unknownBucketCount: sanitized.unknownBucketCount,
          });

          const insJob = await client.query<{ id: string; created_at: string }>(
            `INSERT INTO atithi_product_v1.report_export_jobs (
                tenant_id, export_ref, report_key, surface, export_format, window_days,
                k_anonymity_min, suppression_mode, row_count, suppressed_bucket_count,
                unknown_bucket_count, digest_sha256, frozen_csv_body, requested_by_user_id,
                requested_by_role, idempotency_key
              ) VALUES (
                $1::uuid, $2, $3, $4, $5, $6, 5, 'BAND_ONLY', $7, $8, $9, $10, $11,
                $12::uuid, $13, $14
              )
              RETURNING id, created_at::text AS created_at`,
            [
              principal.tenantId,
              exportRef,
              spec.reportKey,
              spec.surface,
              parsed.data.exportFormat,
              parsed.data.windowDays,
              csvPayload.rowCount,
              csvPayload.suppressedBucketCount,
              csvPayload.unknownBucketCount,
              csvPayload.sha256Hex,
              csvPayload.csv,
              principal.userId,
              principal.role,
              parsed.data.idempotencyKey,
            ]
          );

          const jobId = insJob.rows[0].id;
          const scopeTag =
            principal.role === 'BUYER' && principal.propertyId
              ? `; property=${principal.propertyId}`
              : principal.role === 'AGENCY' && principal.agencyId
                ? `; agency=${principal.agencyId}`
                : '';
          await client.query(
            `INSERT INTO atithi_product_v1.report_export_events (
                tenant_id, export_job_id, export_ref, event_kind,
                actor_user_id, actor_role, note_safe, idempotency_key
              ) VALUES (
                $1::uuid, $2::uuid, $3, 'GENERATED', $4::uuid, $5, $6, $7
              )`,
            [
              principal.tenantId,
              jobId,
              exportRef,
              principal.userId,
              principal.role,
              `Aggregated privacy-safe export generated (${csvPayload.rowCount} rows${parsed.data.cityCode ? `; city=${parsed.data.cityCode}` : ''}${scopeTag}${truncated ? '; truncated at 500' : ''})`,
              `${parsed.data.idempotencyKey}:generated`,
            ]
          );

          return {
            jobId,
            createdAt: insJob.rows[0].created_at,
            truncated,
            csvPayload,
          };
        }
      );

      sendJson(res, 201, {
        status: 'CREATED',
        truncated: outcome.truncated,
        job: {
          id: outcome.jobId,
          exportRef,
          reportKey: spec.reportKey,
          surface: spec.surface,
          exportFormat: parsed.data.exportFormat,
          windowDays: parsed.data.windowDays,
          kAnonymityMin: REPORT_K_ANONYMITY_MIN,
          suppressionMode: REPORT_SUPPRESSION_MODE,
          rowCount: outcome.csvPayload.rowCount,
          truncated: outcome.truncated,
          digestSha256: outcome.csvPayload.sha256Hex,
          createdAt: outcome.createdAt,
        },
        csvPreview: parsed.data.exportFormat === 'CSV' ? outcome.csvPayload.csv : undefined,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'CSV_CELL_CONTAINS_FORBIDDEN_PII_OR_GPS') {
        sendErr(res, 400, 'NOTES_CONTAIN_PII', 'Export aborted: source bucket contains forbidden PII or GPS');
        return true;
      }
      handlePgError(err, res);
    }
    return true;
  }

  // --------------------------------------------------------------------------
  // 6. GET /download?jobId=... (streams sanitized CSV attachment & logs DOWNLOADED)
  // --------------------------------------------------------------------------
  if (subPath === 'download' && method === 'GET') {
    const reqScope = extractOwnershipScopeFromUrl(url.searchParams);
    const earlyPerm = assertSurfacePermission(principal, principal.role, reqScope);
    if (!earlyPerm.ok) {
      sendErr(res, 403, 'FORBIDDEN', earlyPerm.error);
      return true;
    }
    const jobId = (url.searchParams.get('jobId') ?? '').trim().toLowerCase();
    if (!STRICT_UUID_REGEX.test(jobId)) {
      sendErr(res, 400, 'INVALID_JOB_ID', 'jobId must be a valid UUID');
      return true;
    }
    const rawCityParam = url.searchParams.get('cityCode');
    const rawDownloadCity =
      rawCityParam !== null && rawCityParam.trim() !== '' ? rawCityParam.trim().toUpperCase() : null;
    if (rawCityParam !== null && (!rawDownloadCity || !CITY_CODE_REGEX.test(rawDownloadCity))) {
      sendErr(res, 400, 'INVALID_CITY_CODE', 'Invalid cityCode parameter');
      return true;
    }

    try {
      const result = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const jobRes = await client.query<{
            id: string;
            export_ref: string;
            report_key: string;
            surface: ReportSurface;
            window_days: number;
            row_count: number;
            digest_sha256: string;
            frozen_csv_body: string | null;
            requested_by_user_id: string | null;
            generated_note?: string | null;
          }>(
            `SELECT id,
                    export_ref,
                    report_key,
                    surface,
                    window_days,
                    row_count,
                    digest_sha256,
                    frozen_csv_body,
                    requested_by_user_id,
                    (
                      SELECT e.note_safe
                        FROM atithi_product_v1.report_export_events e
                       WHERE e.tenant_id = report_export_jobs.tenant_id
                         AND e.export_job_id = report_export_jobs.id
                         AND e.event_kind = 'GENERATED'
                       ORDER BY e.created_at DESC
                       LIMIT 1
                    ) AS generated_note
               FROM atithi_product_v1.report_export_jobs
              WHERE tenant_id = $1::uuid
                AND id = $2::uuid
              LIMIT 1`,
            [principal.tenantId, jobId]
          );
          const job = jobRes.rows[0];
          if (!job) {
            return { found: false as const };
          }
          const perm = assertSurfacePermission(principal, job.surface, reqScope);
          if (!perm.ok) {
            return { found: true as const, forbidden: true as const, error: perm.error };
          }

          if (principal.role === 'AGENCY') {
            if (
              !job.requested_by_user_id ||
              job.requested_by_user_id.toLowerCase() !== principal.userId
            ) {
              return {
                found: true as const,
                forbidden: true as const,
                error: 'AGENCY cannot download export job owned by another agency',
              };
            }
          } else if (principal.role === 'BUYER') {
            const storedPropMatch = /;\s*property=([0-9a-f-]{36})/i.exec(job.generated_note ?? '');
            const jobOwner = job.requested_by_user_id
              ? await ctx.productApiCtx.repository.getUserById(
                  principal.tenantId,
                  job.requested_by_user_id
                )
              : null;
            const jobPropertyId =
              storedPropMatch?.[1]?.toLowerCase() ?? jobOwner?.propertyId?.toLowerCase() ?? null;
            if (
              !principal.propertyId ||
              !job.requested_by_user_id ||
              job.requested_by_user_id.toLowerCase() !== principal.userId ||
              !jobPropertyId ||
              jobPropertyId !== principal.propertyId.toLowerCase()
            ) {
              return {
                found: true as const,
                forbidden: true as const,
                error: 'BUYER cannot download export job for a property_id they do not own',
              };
            }
          }

          const storedCityMatch = /;\s*city=([A-Z0-9_-]{2,16})/i.exec(job.generated_note ?? '');
          const storedCityCode = storedCityMatch ? storedCityMatch[1].toUpperCase() : null;

          if (rawDownloadCity !== null && rawDownloadCity !== storedCityCode) {
            return {
              found: true as const,
              forbidden: false as const,
              cityScopeMismatch: true as const,
            };
          }

          let csvToServe: string;
          let computedShaHex: string;
          let rowCountForAudit: number;
          let truncatedForAudit: boolean;

          if (typeof job.frozen_csv_body === 'string') {
            csvToServe = job.frozen_csv_body;
            computedShaHex = crypto.createHash('sha256').update(csvToServe, 'utf8').digest('hex');
            rowCountForAudit = Number(job.row_count ?? 0);
            truncatedForAudit = /;\s*truncated at 500/i.test(job.generated_note ?? '');
          } else {
            // Legacy fallback only for pre-migration rows without frozen_csv_body
            const spec = REPORT_CATALOG_BY_KEY.get(job.report_key);
            const sourceDomain = spec?.sourceDomain ?? 'FILL_RATE';
            const srcRes = await client.query<{
              bucket_cohort_key: string;
              metric_date: string;
              city_code: string;
              role_tag: string;
              cohort_size: number;
              metric_numerator: string | null;
              metric_denominator: string | null;
              amount_paise: string | null;
            }>(
              `SELECT bucket_cohort_key,
                      to_char(metric_date, 'YYYY-MM-DD') AS metric_date,
                      city_code,
                      role_tag,
                      cohort_size,
                      metric_numerator,
                      metric_denominator,
                      amount_paise
                 FROM atithi_product_v1.report_source_events
                WHERE tenant_id = $1::uuid
                  AND source_domain = $2
                  AND surface = $3
                  AND metric_date >= ((now() AT TIME ZONE 'Asia/Kolkata')::date - ($4::int - 1))
                  AND ($5::text IS NULL OR city_code = $5)
                ORDER BY metric_date DESC, created_at DESC, id DESC
                LIMIT ${EXPORT_MAX_ROWS + 1}`,
              [principal.tenantId, sourceDomain, job.surface, job.window_days, storedCityCode]
            );

            truncatedForAudit = srcRes.rows.length > EXPORT_MAX_ROWS;
            const boundedRows = truncatedForAudit ? srcRes.rows.slice(0, EXPORT_MAX_ROWS) : srcRes.rows;

            const observations: RawCohortObservation[] = boundedRows.map((r) => ({
              bucketKey: r.bucket_cohort_key,
              metricDate: r.metric_date,
              cityCode: r.city_code,
              roleTag: r.role_tag,
              cohortSize: typeof r.cohort_size === 'number' ? r.cohort_size : Number(r.cohort_size),
              metricNumerator: r.metric_numerator === null ? null : Number(r.metric_numerator),
              metricDenominator: r.metric_denominator === null ? null : Number(r.metric_denominator),
              amountPaise: r.amount_paise === null ? null : exactLegacyPaise(r.amount_paise),
            }));

            const sanitized = sanitizeReportObservations(observations, REPORT_K_ANONYMITY_MIN);
            const csvPayload = generateSafeReportCsv({
              reportKey: job.report_key,
              surface: job.surface,
              buckets: sanitized.buckets,
              suppressedBucketCount: sanitized.suppressedBucketCount,
              unknownBucketCount: sanitized.unknownBucketCount,
            });
            csvToServe = csvPayload.csv;
            computedShaHex = csvPayload.sha256Hex;
            rowCountForAudit = csvPayload.rowCount;
          }

          const computedBuf = Buffer.from(computedShaHex, 'utf8');
          const storedBuf = Buffer.from(String(job.digest_sha256 ?? ''), 'utf8');
          if (
            computedBuf.length === 0 ||
            computedBuf.length !== storedBuf.length ||
            !crypto.timingSafeEqual(computedBuf, storedBuf)
          ) {
            return {
              found: true as const,
              forbidden: false as const,
              cityScopeMismatch: false as const,
              digestMismatch: true as const,
            };
          }

          const downloadIdem = `dl:${job.id}:${crypto.randomBytes(6).toString('hex')}`;
          await client.query(
            `INSERT INTO atithi_product_v1.report_export_events (
                tenant_id, export_job_id, export_ref, event_kind,
                actor_user_id, actor_role, note_safe, idempotency_key
              ) VALUES (
                $1::uuid, $2::uuid, $3, 'DOWNLOADED', $4::uuid, $5, $6, $7
              )`,
            [
              principal.tenantId,
              job.id,
              job.export_ref,
              principal.userId,
              principal.role,
              sanitizeCsvCellString(
                `CSV attachment downloaded (${rowCountForAudit} rows${storedCityCode ? `; city=${storedCityCode}` : ''}${truncatedForAudit ? '; truncated at 500' : ''})`
              ),
              downloadIdem,
            ]
          );

          return {
            found: true as const,
            forbidden: false as const,
            cityScopeMismatch: false as const,
            digestMismatch: false as const,
            exportRef: job.export_ref,
            truncated: truncatedForAudit,
            csv: csvToServe,
          };
        }
      );

      if (!result.found) {
        sendErr(res, 404, 'JOB_NOT_FOUND', 'Export job not found in tenant scope');
        return true;
      }
      if (result.forbidden) {
        sendErr(res, 403, 'FORBIDDEN', result.error);
        return true;
      }
      if (result.cityScopeMismatch) {
        sendErr(
          res,
          400,
          'CITY_SCOPE_MISMATCH',
          'Requested cityCode does not match the export job scope'
        );
        return true;
      }
      if (result.digestMismatch) {
        sendErr(
          res,
          409,
          'DIGEST_MISMATCH',
          'Export CSV digest does not match stored job SHA-256 digest'
        );
        return true;
      }

      const safeFileRef = result.exportRef.replace(/[^A-Za-z0-9_-]/g, '');
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${safeFileRef}.csv"`,
        'X-Report-Truncated': result.truncated ? 'true' : 'false',
        'Cache-Control': 'no-store',
      });
      res.end(result.csv);
    } catch (err) {
      handlePgError(err, res);
    }
    return true;
  }

  // --------------------------------------------------------------------------
  // 7. POST /source-events (ADMIN-only cohort bucket write)
  // --------------------------------------------------------------------------
  if (subPath === 'source-events' && method === 'POST') {
    if (principal.role !== 'ADMIN') {
      sendErr(res, 403, 'FORBIDDEN', 'Only ADMIN may record aggregate report source cohorts');
      return true;
    }
    const bodyRes = await readJsonBody(req);
    if (!bodyRes.ok) {
      sendErr(res, bodyRes.status, bodyRes.code, bodyRes.error);
      return true;
    }
    const parsed = sourceEventCreateSchema.safeParse(bodyRes.value);
    if (!parsed.success) {
      sendErr(res, 400, 'VALIDATION_ERROR', 'Invalid report source event payload');
      return true;
    }
    if (containsCohortKeyPii(parsed.data.bucketCohortKey)) {
      sendErr(
        res,
        400,
        'NOTES_CONTAIN_PII',
        'bucketCohortKey must not contain email, phone, or personal dot-name identifiers'
      );
      return true;
    }
    const hasNum = parsed.data.metricNumerator !== undefined && parsed.data.metricNumerator !== null;
    const hasDen = parsed.data.metricDenominator !== undefined && parsed.data.metricDenominator !== null;
    if (hasNum !== hasDen) {
      sendErr(
        res,
        400,
        'VALIDATION_ERROR',
        'metricNumerator and metricDenominator must both be provided or both omitted'
      );
      return true;
    }
    if (
      hasNum &&
      hasDen &&
      (parsed.data.metricDenominator! < REPORT_K_ANONYMITY_MIN ||
        parsed.data.metricNumerator! < 0 ||
        parsed.data.metricNumerator! > parsed.data.metricDenominator!)
    ) {
      sendErr(
        res,
        400,
        'VALIDATION_ERROR',
        'metricNumerator must be between 0 and metricDenominator (and metricDenominator >= 5)'
      );
      return true;
    }
    const safeRole = validateSafeTextOrFail(parsed.data.roleTag, 48);
    if (!safeRole.ok) {
      sendErr(res, 400, safeRole.code, safeRole.error);
      return true;
    }

    try {
      const ins = await withTenantTx(
        pool,
        { tenantId: principal.tenantId, role: ctx.txRole },
        async (client) => {
          const q = await client.query<{ id: string; created_at: string }>(
            `INSERT INTO atithi_product_v1.report_source_events (
                tenant_id, source_domain, surface, metric_date, city_code,
                role_tag, bucket_cohort_key, cohort_size, metric_numerator,
                metric_denominator, amount_paise, actor_user_id, idempotency_key
              ) VALUES (
                $1::uuid, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11, $12::uuid, $13
              )
              RETURNING id, created_at::text AS created_at`,
            [
              principal.tenantId,
              parsed.data.sourceDomain,
              parsed.data.surface,
              parsed.data.metricDate,
              parsed.data.cityCode,
              safeRole.text,
              parsed.data.bucketCohortKey,
              parsed.data.cohortSize,
              parsed.data.metricNumerator ?? null,
              parsed.data.metricDenominator ?? null,
              parsed.data.amountPaise ?? null,
              principal.userId,
              parsed.data.idempotencyKey,
            ]
          );
          return q.rows[0];
        }
      );

      sendJson(res, 201, {
        status: 'CREATED',
        sourceEvent: {
          id: ins.id,
          sourceDomain: parsed.data.sourceDomain,
          surface: parsed.data.surface,
          metricDate: parsed.data.metricDate,
          cityCode: parsed.data.cityCode,
          roleTag: safeRole.text,
          bucketCohortKey: parsed.data.bucketCohortKey,
          cohortBand: bucketCohortCountBand(parsed.data.cohortSize, REPORT_K_ANONYMITY_MIN).cohortBand,
          createdAt: ins.created_at,
        },
      });
    } catch (err) {
      handlePgError(err, res);
    }
    return true;
  }

  // Fallback for unknown subpaths under /api/v1/reports-exports/
  void uuidSchema;
  sendErr(res, 404, 'NOT_FOUND', 'Unknown reports-exports endpoint');
  return true;
}
