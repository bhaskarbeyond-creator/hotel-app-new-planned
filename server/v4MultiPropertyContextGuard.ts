/**
 * AtithiOps V4 — Strict Multi-Property Hotel-Group Context Guard
 *
 * Pure, zero-dependency server authorization module enforcing:
 *   1. Strict tenant isolation (`actor.tenantId === resource.tenantId`) — even `ADMIN` is
 *      strictly bounded to its own `tenantId` (zero cross-tenant leakage).
 *   2. Explicit property allowlist verification (`actor.authorizedPropertyIds.includes(requestedPropertyId)`)
 *      so hotel-group GMs/delegates can act ONLY on their explicitly delegated properties.
 *   3. Anti-spoofing header/query/body reconciliation rejecting forged `x-property-id`,
 *      conflicting header/query values, or multi-value header smuggling with `403 PROPERTY_SCOPE_DENIED`.
 *   4. Fail-closed missing property context (`400 PROPERTY_CONTEXT_MISSING` / `403 PROPERTY_SCOPE_DENIED`)
 *      and opaque `404 RESOURCE_NOT_FOUND` (or `403`) on cross-tenant / cross-property IDOR
 *      without leaking target tenant or property identifiers.
 *   5. Parameterized SQL `property_id` filter builder (zero raw SQL string interpolation).
 */

export type MultiPropertyRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export type MultiPropertyErrorCode =
  | 'UNAUTHENTICATED'
  | 'UNAUTHORIZED_ROLE'
  | 'INVALID_TENANT_ID'
  | 'INVALID_PROPERTY_ID'
  | 'PROPERTY_CONTEXT_MISSING'
  | 'PROPERTY_HEADER_CONFLICT'
  | 'PROPERTY_SCOPE_DENIED'
  | 'RESOURCE_NOT_FOUND';

export interface MultiPropertyActorContext {
  readonly userId: string;
  readonly role: string;
  readonly tenantId: string;
  readonly sessionActive: boolean;
  readonly authorizedPropertyIds: readonly string[];
  /**
   * Explicit opt-in for tenant-wide ADMIN routes ONLY when `authorizedPropertyIds`
   * is intentionally empty. Still strictly bounded to `actor.tenantId`.
   */
  readonly tenantWideAdmin?: boolean;
}

export interface MultiPropertyResourceRef {
  readonly resourceId: string;
  readonly tenantId: string;
  readonly propertyId: string;
}

export interface UntrustedPropertyRequestInput {
  readonly headers?: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly queryPropertyId?: unknown;
  readonly bodyPropertyId?: unknown;
  readonly explicitPropertyId?: unknown;
}

export interface EvaluateMultiPropertyAccessInput {
  readonly actor: MultiPropertyActorContext;
  readonly request?: UntrustedPropertyRequestInput;
  readonly resource?: MultiPropertyResourceRef;
  /**
   * IDOR HTTP status policy when `resource.tenantId !== actor.tenantId` or
   * `resource.propertyId` falls outside the caller's authorized property scope.
   * Defaults to `'404'` to prevent cross-tenant / cross-property IDOR enumeration.
   */
  readonly idorStatusMode?: '404' | '403';
  /**
   * When true (default), an explicit `requestedPropertyId` must be present in the
   * request (header/query/body/explicit) rather than silently guessing.
   */
  readonly requireExplicitRequestedPropertyId?: boolean;
}

export type MultiPropertyGuardResult =
  | {
      readonly ok: true;
      readonly httpStatus: 200;
      readonly tenantId: string;
      readonly propertyId: string;
      readonly authorizedPropertyIds: readonly string[];
      readonly role: MultiPropertyRole;
    }
  | {
      readonly ok: false;
      readonly httpStatus: 400 | 401 | 403 | 404;
      readonly code: MultiPropertyErrorCode;
      readonly message: string;
    };

export interface ScopedPropertySqlFilter {
  readonly sqlPredicate: string;
  readonly params: readonly [string, readonly string[]];
}

// RFC-4122 / RFC-9562 UUID versions 1-7
const STRICT_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ALLOWED_ROLES: ReadonlySet<string> = new Set<MultiPropertyRole>([
  'ADMIN',
  'BUYER',
  'AGENCY',
  'WORKER',
]);

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

function fail(
  httpStatus: 400 | 401 | 403 | 404,
  code: MultiPropertyErrorCode,
  message: string
): MultiPropertyGuardResult {
  return Object.freeze({
    ok: false,
    httpStatus,
    code,
    message,
  });
}

export function normalizeStrictUuid(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length !== 36) return null;
  if (!STRICT_UUID_RE.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

function normalizeAuthorizedProperties(
  rawList: readonly string[] | unknown
): { readonly ok: true; readonly ids: readonly string[] } | { readonly ok: false } {
  if (!Array.isArray(rawList)) {
    return { ok: false };
  }
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawList) {
    const normalized = normalizeStrictUuid(raw);
    if (!normalized) {
      return { ok: false };
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      deduped.push(normalized);
    }
  }
  return { ok: true, ids: Object.freeze(deduped) };
}

function readSingleHeaderValue(
  headers: Readonly<Record<string, string | readonly string[] | undefined>>,
  targetLowerName: string
):
  | { readonly present: false }
  | { readonly present: true; readonly valid: true; readonly value: string }
  | { readonly present: true; readonly valid: false; readonly reason: string } {
  const matches: string[] = [];
  for (const key of Object.keys(headers)) {
    if (FORBIDDEN_KEYS.has(key)) {
      return { present: true, valid: false, reason: 'Forbidden header key' };
    }
    if (key.toLowerCase() !== targetLowerName) continue;
    const rawVal = headers[key];
    if (rawVal === undefined) continue;
    if (Array.isArray(rawVal)) {
      if (rawVal.length === 0) continue;
      if (rawVal.length > 1) {
        return { present: true, valid: false, reason: `Duplicate ${targetLowerName} header values rejected` };
      }
      if (typeof rawVal[0] !== 'string') {
        return { present: true, valid: false, reason: `Invalid ${targetLowerName} header type` };
      }
      matches.push(rawVal[0]);
    } else if (typeof rawVal === 'string') {
      matches.push(rawVal);
    } else {
      return { present: true, valid: false, reason: `Invalid ${targetLowerName} header type` };
    }
  }

  if (matches.length === 0) return { present: false };
  if (matches.length > 1) {
    return { present: true, valid: false, reason: `Conflicting ${targetLowerName} headers rejected` };
  }
  const single = matches[0].trim();
  if (!single) return { present: false };
  if (single.includes(',')) {
    return { present: true, valid: false, reason: `Comma-delimited ${targetLowerName} smuggling rejected` };
  }
  return { present: true, valid: true, value: single };
}

/**
 * Extracts and cross-validates `propertyId` from untrusted headers, query, body, or explicit param.
 * Rejects multi-value smuggling, malformed UUIDs, or conflicting sources (header != query/body).
 */
export function extractRequestedPropertyId(
  input: UntrustedPropertyRequestInput | undefined
):
  | { readonly ok: true; readonly propertyId: string | null }
  | {
      readonly ok: false;
      readonly httpStatus: 400 | 403;
      readonly code: 'INVALID_PROPERTY_ID' | 'PROPERTY_HEADER_CONFLICT';
      readonly message: string;
    } {
  if (!input) {
    return { ok: true, propertyId: null };
  }

  const collected: Array<{ readonly source: string; readonly value: string }> = [];

  if (input.headers) {
    for (const headerName of ['x-property-id', 'x-atithi-property-id']) {
      const h = readSingleHeaderValue(input.headers, headerName);
      if (h.present) {
        if (!h.valid) {
          return {
            ok: false,
            httpStatus: 403,
            code: 'PROPERTY_HEADER_CONFLICT',
            message: 'Conflicting or malformed property header rejected',
          };
        }
        const normalized = normalizeStrictUuid(h.value);
        if (!normalized) {
          return {
            ok: false,
            httpStatus: 400,
            code: 'INVALID_PROPERTY_ID',
            message: 'Requested propertyId header must be a valid UUID',
          };
        }
        collected.push({ source: headerName, value: normalized });
      }
    }
  }

  const scalarSources: Array<readonly [string, unknown]> = [
    ['queryPropertyId', input.queryPropertyId],
    ['bodyPropertyId', input.bodyPropertyId],
    ['explicitPropertyId', input.explicitPropertyId],
  ];

  for (const [sourceName, raw] of scalarSources) {
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== 'string') {
      return {
        ok: false,
        httpStatus: 400,
        code: 'INVALID_PROPERTY_ID',
        message: `${sourceName} must be a valid UUID string`,
      };
    }
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = normalizeStrictUuid(trimmed);
    if (!normalized) {
      return {
        ok: false,
        httpStatus: 400,
        code: 'INVALID_PROPERTY_ID',
        message: `${sourceName} must be a valid UUID`,
      };
    }
    collected.push({ source: sourceName, value: normalized });
  }

  if (collected.length === 0) {
    return { ok: true, propertyId: null };
  }

  const canonical = collected[0].value;
  for (let i = 1; i < collected.length; i += 1) {
    if (collected[i].value !== canonical) {
      return {
        ok: false,
        httpStatus: 403,
        code: 'PROPERTY_HEADER_CONFLICT',
        message: 'Conflicting propertyId values across request headers, query, or payload',
      };
    }
  }

  return { ok: true, propertyId: canonical };
}

/**
 * Evaluates full fail-closed multi-property & tenant authorization.
 */
export function evaluateMultiPropertyContext(
  input: EvaluateMultiPropertyAccessInput
): MultiPropertyGuardResult {
  const { actor, request, resource } = input;
  const idorStatusMode = input.idorStatusMode ?? '404';
  const requireExplicit = input.requireExplicitRequestedPropertyId !== false;

  if (!actor || actor.sessionActive !== true) {
    return fail(401, 'UNAUTHENTICATED', 'Active authenticated session is required');
  }

  const actorId = normalizeStrictUuid(actor.userId);
  if (!actorId) {
    return fail(401, 'UNAUTHENTICATED', 'Valid actor identity is required');
  }

  const normalizedRole = typeof actor.role === 'string' ? actor.role.trim().toUpperCase() : '';
  if (normalizedRole === 'SYSTEM' || !ALLOWED_ROLES.has(normalizedRole)) {
    return fail(403, 'UNAUTHORIZED_ROLE', 'Caller role is not permitted for property-scoped access');
  }
  const role = normalizedRole as MultiPropertyRole;

  const actorTenantId = normalizeStrictUuid(actor.tenantId);
  if (!actorTenantId) {
    return fail(400, 'INVALID_TENANT_ID', 'Valid actor tenantId UUID is required');
  }

  const propsRes = normalizeAuthorizedProperties(actor.authorizedPropertyIds);
  if (!propsRes.ok) {
    return fail(403, 'PROPERTY_SCOPE_DENIED', 'Actor authorizedPropertyIds contains invalid property UUIDs');
  }
  const authorizedIds = propsRes.ids;
  const isTenantWideAdmin = role === 'ADMIN' && actor.tenantWideAdmin === true && authorizedIds.length === 0;

  if (!isTenantWideAdmin && authorizedIds.length === 0) {
    return fail(403, 'PROPERTY_SCOPE_DENIED', 'Actor has no authorized properties in active tenant');
  }

  // Extract and validate untrusted requested propertyId (header/query/body/explicit)
  const reqPropRes = extractRequestedPropertyId(request);
  if (!reqPropRes.ok) {
    return fail(reqPropRes.httpStatus, reqPropRes.code, reqPropRes.message);
  }
  let effectiveRequestedPropertyId = reqPropRes.propertyId;

  // Validate resource tenant + property BEFORE revealing property authorization when tenant mismatches
  if (resource) {
    const resourceId = normalizeStrictUuid(resource.resourceId);
    const resourceTenantId = normalizeStrictUuid(resource.tenantId);
    const resourcePropertyId = normalizeStrictUuid(resource.propertyId);

    if (!resourceId || !resourceTenantId || !resourcePropertyId) {
      return fail(404, 'RESOURCE_NOT_FOUND', 'Target resource was not found');
    }

    // Strict tenant boundary even for ADMIN — zero cross-tenant leakage
    if (resourceTenantId !== actorTenantId) {
      return fail(
        idorStatusMode === '403' ? 403 : 404,
        idorStatusMode === '403' ? 'PROPERTY_SCOPE_DENIED' : 'RESOURCE_NOT_FOUND',
        idorStatusMode === '403'
          ? 'Access denied outside active tenant scope'
          : 'Resource not found in active tenant scope'
      );
    }

    // Verify requestedPropertyId (if provided) against actor allowlist first to stop header spoofing with 403
    if (effectiveRequestedPropertyId !== null) {
      if (!isTenantWideAdmin && !authorizedIds.includes(effectiveRequestedPropertyId)) {
        return fail(403, 'PROPERTY_SCOPE_DENIED', 'Requested propertyId is outside actor property scope');
      }
      // Cross-property IDOR: caller asked for authorized property A (or spoofed), but resource belongs to property B
      if (resourcePropertyId !== effectiveRequestedPropertyId) {
        return fail(
          idorStatusMode === '403' ? 403 : 404,
          idorStatusMode === '403' ? 'PROPERTY_SCOPE_DENIED' : 'RESOURCE_NOT_FOUND',
          idorStatusMode === '403'
            ? 'Resource does not belong to the active property scope'
            : 'Resource not found in active property scope'
        );
      }
    } else if (requireExplicit) {
      return fail(400, 'PROPERTY_CONTEXT_MISSING', 'Explicit propertyId context is required');
    } else {
      effectiveRequestedPropertyId = resourcePropertyId;
    }

    if (!isTenantWideAdmin && !authorizedIds.includes(resourcePropertyId)) {
      return fail(
        idorStatusMode === '403' ? 403 : 404,
        idorStatusMode === '403' ? 'PROPERTY_SCOPE_DENIED' : 'RESOURCE_NOT_FOUND',
        idorStatusMode === '403'
          ? 'Target property is outside actor property scope'
          : 'Resource not found in authorized property scope'
      );
    }

    return Object.freeze({
      ok: true,
      httpStatus: 200,
      tenantId: actorTenantId,
      propertyId: resourcePropertyId,
      authorizedPropertyIds: isTenantWideAdmin ? Object.freeze([resourcePropertyId]) : authorizedIds,
      role,
    });
  }

  // No resource provided yet (collection / create / header-context resolution)
  if (effectiveRequestedPropertyId === null) {
    if (requireExplicit || authorizedIds.length !== 1) {
      return fail(400, 'PROPERTY_CONTEXT_MISSING', 'Explicit propertyId context is required');
    }
    effectiveRequestedPropertyId = authorizedIds[0];
  }

  if (!isTenantWideAdmin && !authorizedIds.includes(effectiveRequestedPropertyId)) {
    return fail(403, 'PROPERTY_SCOPE_DENIED', 'Requested propertyId is outside actor authorizedPropertyIds');
  }

  return Object.freeze({
    ok: true,
    httpStatus: 200,
    tenantId: actorTenantId,
    propertyId: effectiveRequestedPropertyId,
    authorizedPropertyIds: isTenantWideAdmin
      ? Object.freeze([effectiveRequestedPropertyId])
      : authorizedIds,
    role,
  });
}

/**
 * Convenience assertion helper throwing a structured status-bearing Error on denial.
 */
export class MultiPropertyScopeError extends Error {
  readonly httpStatus: 400 | 401 | 403 | 404;
  readonly code: MultiPropertyErrorCode;

  constructor(httpStatus: 400 | 401 | 403 | 404, code: MultiPropertyErrorCode, message: string) {
    super(message);
    this.name = 'MultiPropertyScopeError';
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

export function assertMultiPropertyContext(
  input: EvaluateMultiPropertyAccessInput
): Extract<MultiPropertyGuardResult, { readonly ok: true }> {
  const result = evaluateMultiPropertyContext(input);
  if (!result.ok) {
    throw new MultiPropertyScopeError(result.httpStatus, result.code, result.message);
  }
  return result;
}

/**
 * Builds a strictly parameterized SQL tenant + property predicate for multi-property reads.
 * Rejects empty allowlists fail-closed so a query never executes unscoped.
 */
export function buildScopedPropertySqlFilter(
  actor: MultiPropertyActorContext,
  requestedPropertyId?: string | null,
  tableAlias?: string
): ScopedPropertySqlFilter {
  const prefix =
    tableAlias && /^[a-z_][a-z0-9_]*$/i.test(tableAlias.trim())
      ? `${tableAlias.trim()}.`
      : '';

  const hasExplicitParam = requestedPropertyId !== undefined && requestedPropertyId !== null;
  if (hasExplicitParam) {
    if (typeof requestedPropertyId !== 'string' || !requestedPropertyId.trim()) {
      throw new MultiPropertyScopeError(400, 'PROPERTY_CONTEXT_MISSING', 'Explicit propertyId context is required');
    }
    const evaluated = evaluateMultiPropertyContext({
      actor,
      request: { explicitPropertyId: requestedPropertyId },
      requireExplicitRequestedPropertyId: true,
    });
    if (!evaluated.ok) {
      throw new MultiPropertyScopeError(evaluated.httpStatus, evaluated.code, evaluated.message);
    }
    return Object.freeze({
      sqlPredicate: `${prefix}tenant_id = $1::uuid AND ${prefix}property_id = ANY($2::uuid[])`,
      params: Object.freeze([evaluated.tenantId, Object.freeze([evaluated.propertyId])] as const),
    });
  }

  if (!actor || actor.sessionActive !== true || !normalizeStrictUuid(actor.userId)) {
    throw new MultiPropertyScopeError(401, 'UNAUTHENTICATED', 'Active authenticated session is required');
  }
  const normalizedRole = typeof actor.role === 'string' ? actor.role.trim().toUpperCase() : '';
  if (normalizedRole === 'SYSTEM' || !ALLOWED_ROLES.has(normalizedRole)) {
    throw new MultiPropertyScopeError(403, 'UNAUTHORIZED_ROLE', 'Caller role is not permitted for property-scoped access');
  }
  const tenantId = normalizeStrictUuid(actor.tenantId);
  if (!tenantId) {
    throw new MultiPropertyScopeError(400, 'INVALID_TENANT_ID', 'Valid actor tenantId UUID is required');
  }
  const propsRes = normalizeAuthorizedProperties(actor.authorizedPropertyIds);
  if (!propsRes.ok || propsRes.ids.length === 0) {
    throw new MultiPropertyScopeError(
      403,
      'PROPERTY_SCOPE_DENIED',
      'Refusing to build unscoped property SQL predicate without authorizedPropertyIds'
    );
  }

  return Object.freeze({
    sqlPredicate: `${prefix}tenant_id = $1::uuid AND ${prefix}property_id = ANY($2::uuid[])`,
    params: Object.freeze([tenantId, propsRes.ids] as const),
  });
}
