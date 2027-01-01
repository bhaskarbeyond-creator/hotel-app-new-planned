import crypto from 'node:crypto';

/**
 * AtithiOps V4 Wave C Route-Contract Drift Detector
 *
 * Cross-checks extracted routes across:
 *   1. Frontend route manifest (`manifestRoutes`)
 *   2. Backend Express mounts (`serverRoutes` — server/index.ts)
 *   3. OpenAPI spec (`openApiRoutes` — openapi.product.v1.yaml)
 *
 * Invariants:
 *   - Pure Node built-ins only (`node:crypto`). Zero external dependencies.
 *   - Strictly 4 actor roles (`ADMIN | BUYER | AGENCY | WORKER`).
 *   - Uses Map / Set / Object.hasOwn ONLY — NEVER `key in obj`.
 *   - Input-order invariant sorting + deterministic SHA-256 drift report digest.
 *   - Zero secret or PII literals; zero swallowed catches.
 */

export type SystemActorRole = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type DriftSeverity = 'P0' | 'P1' | 'P2';

export type RouteDriftCode =
  | 'UNMOUNTED_OPENAPI_PATH'
  | 'UNDOCUMENTED_SERVER_ROUTE'
  | 'FAKE_WIRED_WITHOUT_ROUTE'
  | 'METHOD_MISMATCH'
  | 'DUPLICATE_ROUTE_KEY'
  | 'LEGACY_UNALIASED_PREFIX';

export type ManifestWireStatus = 'WIRED' | 'INTEGRATION_PENDING' | 'PLANNED';

export type DriftReportStatus = 'PASS' | 'FAIL';

export type RouteDriftCheckerErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_HTTP_METHOD'
  | 'INVALID_ROUTE_PATH'
  | 'UNAUTHORIZED_ACTOR_ROLE';

export class WaveCRouteDriftCheckerError extends Error {
  readonly code: RouteDriftCheckerErrorCode;

  constructor(code: RouteDriftCheckerErrorCode, message: string) {
    super(message);
    this.name = 'WaveCRouteDriftCheckerError';
    this.code = code;
  }
}

export const SYSTEM_ACTOR_ROLES: readonly SystemActorRole[] = Object.freeze([
  'ADMIN',
  'BUYER',
  'AGENCY',
  'WORKER',
]);

const ALLOWED_ROLE_SET: ReadonlySet<string> = new Set(SYSTEM_ACTOR_ROLES);
const ALLOWED_HTTP_METHODS: ReadonlySet<string> = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);

export interface ManifestRouteInput {
  readonly destinationId: string;
  readonly role: SystemActorRole;
  readonly status: ManifestWireStatus;
  readonly method: HttpMethod;
  readonly path: string;
}

export interface ServerRouteInput {
  readonly method: HttpMethod;
  readonly path: string;
  readonly roles?: readonly SystemActorRole[];
  readonly aliasedFromV1?: boolean;
}

export interface OpenApiRouteInput {
  readonly method: HttpMethod;
  readonly path: string;
  readonly operationId?: string;
  readonly roles?: readonly SystemActorRole[];
}

export interface RouteExemptionInput {
  readonly path: string;
  readonly method?: HttpMethod | '*';
  readonly reason: string;
}

export interface RouteDriftCheckInput {
  readonly manifestRoutes: readonly ManifestRouteInput[];
  readonly serverRoutes: readonly ServerRouteInput[];
  readonly openApiRoutes: readonly OpenApiRouteInput[];
  readonly exemptions?: readonly RouteExemptionInput[];
  readonly exemptionReasonsByPath?: Readonly<Record<string, string>>;
}

export interface RouteDriftFinding {
  readonly code: RouteDriftCode;
  readonly severity: DriftSeverity;
  readonly method: HttpMethod;
  readonly canonicalPath: string;
  readonly source: 'MANIFEST' | 'SERVER' | 'OPENAPI' | 'CROSS_SOURCE';
  readonly detail: string;
}

export interface RouteDriftReport {
  readonly status: DriftReportStatus;
  readonly zeroDrift: boolean;
  readonly p0Count: number;
  readonly p1Count: number;
  readonly p2Count: number;
  readonly exemptedSkippedCount: number;
  readonly findings: readonly RouteDriftFinding[];
  readonly reportDigestSha256: string;
}

function assertMethod(raw: unknown): HttpMethod {
  if (typeof raw !== 'string') {
    throw new WaveCRouteDriftCheckerError(
      'INVALID_HTTP_METHOD',
      'HTTP method must be a string.'
    );
  }
  const upper = raw.trim().toUpperCase();
  if (!ALLOWED_HTTP_METHODS.has(upper)) {
    throw new WaveCRouteDriftCheckerError(
      'INVALID_HTTP_METHOD',
      `Unsupported HTTP method: ${upper}.`
    );
  }
  return upper as HttpMethod;
}

function assertRoles(roles: unknown, context: string): void {
  if (roles === undefined) return;
  if (!Array.isArray(roles)) {
    throw new WaveCRouteDriftCheckerError(
      'UNAUTHORIZED_ACTOR_ROLE',
      `${context} roles must be an array.`
    );
  }
  for (const r of roles) {
    if (typeof r !== 'string' || !ALLOWED_ROLE_SET.has(r)) {
      throw new WaveCRouteDriftCheckerError(
        'UNAUTHORIZED_ACTOR_ROLE',
        `${context} contains invalid actor role (allowed: ADMIN | BUYER | AGENCY | WORKER).`
      );
    }
  }
}

/**
 * Normalizes paths and canonicalizes Express (`:id`) and OpenAPI (`{id}`) parameters
 * to `{param}` so matching is independent of parameter syntax.
 */
function normalizeRoutePath(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new WaveCRouteDriftCheckerError(
      'INVALID_ROUTE_PATH',
      'Route path must be a non-empty string.'
    );
  }
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) {
    throw new WaveCRouteDriftCheckerError(
      'INVALID_ROUTE_PATH',
      `Route path must begin with "/": ${trimmed}.`
    );
  }
  const withoutTrailing =
    trimmed.length > 1 ? trimmed.replace(/\/+$/, '') : trimmed;
  const segments = withoutTrailing.split('/').map((seg, idx) => {
    if (idx === 0) return '';
    if (seg.startsWith(':') && seg.length > 1) {
      return '{param}';
    }
    if (seg.startsWith('{') && seg.endsWith('}') && seg.length > 2) {
      return '{param}';
    }
    return seg;
  });
  return segments.join('/') || '/';
}

function routeTupleKey(method: HttpMethod, canonicalPath: string): string {
  return JSON.stringify([method, canonicalPath]);
}

function severityRank(severity: DriftSeverity): number {
  switch (severity) {
    case 'P0':
      return 0;
    case 'P1':
      return 1;
    case 'P2':
      return 2;
  }
}

function buildExemptionMatcher(
  exemptions?: readonly RouteExemptionInput[],
  exemptionReasonsByPath?: Readonly<Record<string, string>>
): {
  isExempt: (method: HttpMethod, canonicalPath: string) => boolean;
  canonicalExemptions: readonly string[];
} {
  const exactTupleSet = new Set<string>();
  const wildcardPathSet = new Set<string>();
  const canonicalExemptions: string[] = [];

  if (exemptions !== undefined) {
    for (const ex of exemptions) {
      if (!ex || typeof ex.reason !== 'string' || ex.reason.trim().length === 0) {
        throw new WaveCRouteDriftCheckerError(
          'INVALID_INPUT',
          'Each route exemption requires a non-empty documented reason.'
        );
      }
      const normPath = normalizeRoutePath(ex.path);
      if (ex.method === undefined || ex.method === '*') {
        wildcardPathSet.add(normPath);
        canonicalExemptions.push(`*:${normPath}:${ex.reason.trim()}`);
      } else {
        const m = assertMethod(ex.method);
        exactTupleSet.add(routeTupleKey(m, normPath));
        canonicalExemptions.push(`${m}:${normPath}:${ex.reason.trim()}`);
      }
    }
  }

  if (exemptionReasonsByPath !== undefined) {
    if (
      exemptionReasonsByPath === null ||
      typeof exemptionReasonsByPath !== 'object' ||
      Array.isArray(exemptionReasonsByPath)
    ) {
      throw new WaveCRouteDriftCheckerError(
        'INVALID_INPUT',
        'exemptionReasonsByPath must be a plain object.'
      );
    }
    const dict = exemptionReasonsByPath as Record<string, unknown>;
    for (const key of Object.keys(dict).sort()) {
      if (!Object.hasOwn(dict, key)) {
        continue;
      }
      const reason = dict[key];
      if (typeof reason !== 'string' || reason.trim().length === 0) {
        throw new WaveCRouteDriftCheckerError(
          'INVALID_INPUT',
          'Exemption reason in exemptionReasonsByPath must be a non-empty string.'
        );
      }
      if (key.startsWith('/')) {
        const normPath = normalizeRoutePath(key);
        wildcardPathSet.add(normPath);
        canonicalExemptions.push(`*:${normPath}:${reason.trim()}`);
      }
    }
  }

  canonicalExemptions.sort();

  return {
    isExempt: (method: HttpMethod, canonicalPath: string): boolean =>
      wildcardPathSet.has(canonicalPath) ||
      exactTupleSet.has(routeTupleKey(method, canonicalPath)),
    canonicalExemptions,
  };
}

export function checkWaveCRouteDrift(
  input: RouteDriftCheckInput
): RouteDriftReport {
  if (
    !input ||
    !Array.isArray(input.manifestRoutes) ||
    !Array.isArray(input.serverRoutes) ||
    !Array.isArray(input.openApiRoutes)
  ) {
    throw new WaveCRouteDriftCheckerError(
      'INVALID_INPUT',
      'manifestRoutes, serverRoutes, and openApiRoutes must all be arrays.'
    );
  }

  const { isExempt, canonicalExemptions } = buildExemptionMatcher(
    input.exemptions,
    input.exemptionReasonsByPath
  );

  const serverByTuple = new Map<
    string,
    { method: HttpMethod; canonicalPath: string; aliasedFromV1: boolean }
  >();
  const serverMethodsByPath = new Map<string, Set<HttpMethod>>();
  const duplicateServerTuples = new Set<string>();
  const sortedServerRecords: string[] = [];

  for (const s of input.serverRoutes) {
    assertRoles(s.roles, 'serverRoute');
    const method = assertMethod(s.method);
    const canonicalPath = normalizeRoutePath(s.path);
    const key = routeTupleKey(method, canonicalPath);
    sortedServerRecords.push(`${method}:${canonicalPath}:${Boolean(s.aliasedFromV1)}`);

    if (serverByTuple.has(key)) {
      duplicateServerTuples.add(key);
    } else {
      serverByTuple.set(key, {
        method,
        canonicalPath,
        aliasedFromV1: s.aliasedFromV1 === true,
      });
    }

    let methodSet = serverMethodsByPath.get(canonicalPath);
    if (!methodSet) {
      methodSet = new Set<HttpMethod>();
      serverMethodsByPath.set(canonicalPath, methodSet);
    }
    methodSet.add(method);
  }

  const openApiByTuple = new Map<
    string,
    { method: HttpMethod; canonicalPath: string; operationId: string }
  >();
  const openApiMethodsByPath = new Map<string, Set<HttpMethod>>();
  const duplicateOpenApiTuples = new Set<string>();
  const sortedOpenApiRecords: string[] = [];

  for (const o of input.openApiRoutes) {
    assertRoles(o.roles, 'openApiRoute');
    const method = assertMethod(o.method);
    const canonicalPath = normalizeRoutePath(o.path);
    const key = routeTupleKey(method, canonicalPath);
    sortedOpenApiRecords.push(
      `${method}:${canonicalPath}:${o.operationId ?? ''}`
    );

    if (openApiByTuple.has(key)) {
      duplicateOpenApiTuples.add(key);
    } else {
      openApiByTuple.set(key, {
        method,
        canonicalPath,
        operationId: o.operationId ?? '',
      });
    }

    let methodSet = openApiMethodsByPath.get(canonicalPath);
    if (!methodSet) {
      methodSet = new Set<HttpMethod>();
      openApiMethodsByPath.set(canonicalPath, methodSet);
    }
    methodSet.add(method);
  }

  const findings: RouteDriftFinding[] = [];
  let exemptedSkippedCount = 0;

  // 1. Duplicate server & OpenAPI route keys (P0)
  for (const dupKey of Array.from(duplicateServerTuples).sort()) {
    const entry = serverByTuple.get(dupKey)!;
    findings.push(
      Object.freeze({
        code: 'DUPLICATE_ROUTE_KEY',
        severity: 'P0',
        method: entry.method,
        canonicalPath: entry.canonicalPath,
        source: 'SERVER',
        detail: `Server defines duplicate route registration for ${entry.method} ${entry.canonicalPath}.`,
      })
    );
  }
  for (const dupKey of Array.from(duplicateOpenApiTuples).sort()) {
    const entry = openApiByTuple.get(dupKey)!;
    findings.push(
      Object.freeze({
        code: 'DUPLICATE_ROUTE_KEY',
        severity: 'P0',
        method: entry.method,
        canonicalPath: entry.canonicalPath,
        source: 'OPENAPI',
        detail: `OpenAPI defines duplicate operation for ${entry.method} ${entry.canonicalPath}.`,
      })
    );
  }

  // 2. OpenAPI vs Server checks (P0 UNMOUNTED_OPENAPI_PATH, P1 METHOD_MISMATCH)
  const methodMismatchPaths = new Set<string>();
  for (const [key, o] of openApiByTuple.entries()) {
    if (isExempt(o.method, o.canonicalPath)) {
      exemptedSkippedCount += 1;
      continue;
    }
    if (!serverByTuple.has(key)) {
      const mountedMethods = serverMethodsByPath.get(o.canonicalPath);
      if (mountedMethods && mountedMethods.size > 0) {
        methodMismatchPaths.add(o.canonicalPath);
        findings.push(
          Object.freeze({
            code: 'METHOD_MISMATCH',
            severity: 'P1',
            method: o.method,
            canonicalPath: o.canonicalPath,
            source: 'CROSS_SOURCE',
            detail: `OpenAPI declares ${o.method} ${o.canonicalPath}, whereas Server mounts [${Array.from(mountedMethods).sort().join(',')}].`,
          })
        );
      } else {
        findings.push(
          Object.freeze({
            code: 'UNMOUNTED_OPENAPI_PATH',
            severity: 'P0',
            method: o.method,
            canonicalPath: o.canonicalPath,
            source: 'OPENAPI',
            detail: `OpenAPI documents ${o.method} ${o.canonicalPath}, which is not mounted on Server.`,
          })
        );
      }
    }
  }

  // 3. Server vs OpenAPI & legacy prefix checks (P1 UNDOCUMENTED_SERVER_ROUTE, P2 LEGACY_UNALIASED_PREFIX)
  for (const [key, s] of serverByTuple.entries()) {
    if (isExempt(s.method, s.canonicalPath)) {
      exemptedSkippedCount += 1;
      continue;
    }
    if (!openApiByTuple.has(key)) {
      // Avoid double-reporting a swap already emitted as METHOD_MISMATCH for this path. Otherwise every
      // undocumented mounted method is reported, including an extra method on a documented path.
      if (!methodMismatchPaths.has(s.canonicalPath)) {
        findings.push(
          Object.freeze({
            code: 'UNDOCUMENTED_SERVER_ROUTE',
            severity: 'P1',
            method: s.method,
            canonicalPath: s.canonicalPath,
            source: 'SERVER',
            detail: `Server mounts ${s.method} ${s.canonicalPath} without matching OpenAPI documentation.`,
          })
        );
      }
    }

    if (
      s.canonicalPath.startsWith('/api/') &&
      !s.canonicalPath.startsWith('/api/v1/') &&
      !s.aliasedFromV1
    ) {
      findings.push(
        Object.freeze({
          code: 'LEGACY_UNALIASED_PREFIX',
          severity: 'P2',
          method: s.method,
          canonicalPath: s.canonicalPath,
          source: 'SERVER',
          detail: `Mounted route ${s.method} ${s.canonicalPath} uses a legacy unversioned /api/ prefix without /api/v1/ alias.`,
        })
      );
    }
  }

  // 4. Manifest WIRED routes must resolve to actual mounted server routes (P0 FAKE_WIRED_WITHOUT_ROUTE / P1 METHOD_MISMATCH)
  const sortedManifestRecords: string[] = [];
  for (const m of input.manifestRoutes) {
    assertRoles([m.role], 'manifestRoute');
    const method = assertMethod(m.method);
    const canonicalPath = normalizeRoutePath(m.path);
    sortedManifestRecords.push(
      `${m.destinationId}:${m.role}:${m.status}:${method}:${canonicalPath}`
    );

    if (m.status !== 'WIRED' || isExempt(method, canonicalPath)) {
      continue;
    }
    const key = routeTupleKey(method, canonicalPath);
    if (!serverByTuple.has(key)) {
      const mountedMethods = serverMethodsByPath.get(canonicalPath);
      if (mountedMethods && mountedMethods.size > 0) {
        findings.push(
          Object.freeze({
            code: 'METHOD_MISMATCH',
            severity: 'P1',
            method,
            canonicalPath,
            source: 'MANIFEST',
            detail: `Manifest destination "${m.destinationId}" expects ${method} ${canonicalPath}, whereas Server mounts [${Array.from(mountedMethods).sort().join(',')}].`,
          })
        );
      } else {
        findings.push(
          Object.freeze({
            code: 'FAKE_WIRED_WITHOUT_ROUTE',
            severity: 'P0',
            method,
            canonicalPath,
            source: 'MANIFEST',
            detail: `Manifest destination "${m.destinationId}" is marked WIRED but ${method} ${canonicalPath} is missing on Server.`,
          })
        );
      }
    }
  }

  findings.sort(
    (a, b) =>
      severityRank(a.severity) - severityRank(b.severity) ||
      a.code.localeCompare(b.code) ||
      a.method.localeCompare(b.method) ||
      a.canonicalPath.localeCompare(b.canonicalPath) ||
      a.source.localeCompare(b.source)
  );

  const p0Count = findings.filter((f) => f.severity === 'P0').length;
  const p1Count = findings.filter((f) => f.severity === 'P1').length;
  const p2Count = findings.filter((f) => f.severity === 'P2').length;
  const zeroDrift = findings.length === 0;
  const status: DriftReportStatus = zeroDrift ? 'PASS' : 'FAIL';

  sortedManifestRecords.sort();
  sortedServerRecords.sort();
  sortedOpenApiRecords.sort();

  const canonical = [
    status,
    String(p0Count),
    String(p1Count),
    String(p2Count),
    sortedManifestRecords.join(';'),
    sortedServerRecords.join(';'),
    sortedOpenApiRecords.join(';'),
    canonicalExemptions.join(';'),
    findings
      .map(
        (f) => `${f.severity}:${f.code}:${f.method}:${f.canonicalPath}:${f.source}`
      )
      .join(';'),
  ].join('|');

  const reportDigestSha256 = crypto
    .createHash('sha256')
    .update(canonical, 'utf8')
    .digest('hex');

  return Object.freeze({
    status,
    zeroDrift,
    p0Count,
    p1Count,
    p2Count,
    exemptedSkippedCount,
    findings: Object.freeze(findings),
    reportDigestSha256,
  });
}
