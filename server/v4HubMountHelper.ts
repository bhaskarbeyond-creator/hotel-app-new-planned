/**
 * Standalone route-registration & fail-closed mount helper for the 9 V4 Hub slice API routers:
 *   - financeControlsApi
 *   - v4ReportsExportsApi
 *   - remainingOps038Api
 *   - waveBApi
 *   - waveXApi
 *   - waveEApi
 *   - waveQApi
 *   - attendanceCoverageApi
 *   - safetySosApi
 *
 * Security invariants:
 *   - Unmounted optional slice handlers ALWAYS fail closed with HTTP 503
 *     `{ ok: false, error: 'SLICE_NOT_MOUNTED', code: 'SLICE_NOT_MOUNTED' }`.
 *   - Never emits synthetic 200 mock responses for unmounted slices.
 *   - Strictly scoped to the 4 authenticated application roles (ADMIN, BUYER, AGENCY, WORKER).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { QueryablePool } from './db';
import type { ProductApiContext } from './productApi';

export const HUB_SLICE_KEYS = [
  'financeControlsApi',
  'v4ReportsExportsApi',
  'remainingOps038Api',
  'waveBApi',
  'waveXApi',
  'waveEApi',
  'waveQApi',
  'attendanceCoverageApi',
  'safetySosApi',
] as const;

export type HubSliceKey = (typeof HUB_SLICE_KEYS)[number];

export interface HubSliceContext {
  pool: QueryablePool | null;
  productApiCtx: ProductApiContext;
  txRole?: 'app_runtime';
}

export type HubSliceHandler<C extends HubSliceContext = HubSliceContext> = (
  req: IncomingMessage,
  res: ServerResponse,
  ctx: C
) => Promise<boolean> | boolean;

export interface HubSliceHandlers {
  readonly financeControlsApi?: HubSliceHandler;
  readonly v4ReportsExportsApi?: HubSliceHandler;
  readonly remainingOps038Api?: HubSliceHandler;
  readonly waveBApi?: HubSliceHandler;
  readonly waveXApi?: HubSliceHandler;
  readonly waveEApi?: HubSliceHandler;
  readonly waveQApi?: HubSliceHandler;
  readonly attendanceCoverageApi?: HubSliceHandler;
  readonly safetySosApi?: HubSliceHandler;
}

export interface HubSliceRouteDescriptor {
  readonly slice: HubSliceKey;
  readonly routePrefixes: readonly string[];
  readonly matchesPathname: (pathname: string) => boolean;
}

export const V4_HUB_SLICE_DESCRIPTORS: readonly HubSliceRouteDescriptor[] = [
  {
    slice: 'financeControlsApi',
    routePrefixes: ['/api/v1/finance-controls'],
    matchesPathname: (pathname) =>
      pathname === '/api/v1/finance-controls' ||
      pathname.startsWith('/api/v1/finance-controls/'),
  },
  {
    slice: 'v4ReportsExportsApi',
    routePrefixes: ['/api/v1/reports/exports'],
    matchesPathname: (pathname) =>
      pathname === '/api/v1/reports/exports' ||
      pathname.startsWith('/api/v1/reports/exports/'),
  },
  {
    slice: 'remainingOps038Api',
    routePrefixes: ['/api/v1/ops/038', '/api/v1/hub/038'],
    matchesPathname: (pathname) =>
      pathname === '/api/v1/ops/038' ||
      pathname.startsWith('/api/v1/ops/038/') ||
      pathname === '/api/v1/hub/038' ||
      pathname.startsWith('/api/v1/hub/038/'),
  },
  {
    slice: 'waveBApi',
    routePrefixes: ['/api/v1/pilot-ops/'],
    matchesPathname: (pathname) => pathname.startsWith('/api/v1/pilot-ops/'),
  },
  {
    slice: 'waveXApi',
    routePrefixes: ['/api/v1/wave-x/', '/api/wave-x/'],
    matchesPathname: (pathname) =>
      pathname.startsWith('/api/v1/wave-x/') || pathname.startsWith('/api/wave-x/'),
  },
  {
    slice: 'waveEApi',
    routePrefixes: ['/api/v1/commercial/'],
    matchesPathname: (pathname) => pathname.startsWith('/api/v1/commercial/'),
  },
  {
    slice: 'waveQApi',
    routePrefixes: ['/api/v1/day-one/'],
    matchesPathname: (pathname) => pathname.startsWith('/api/v1/day-one/'),
  },
  {
    slice: 'attendanceCoverageApi',
    routePrefixes: ['/api/v1/venues/coverage', '/api/v1/bookings/:id/attendance-summary'],
    matchesPathname: (pathname) =>
      pathname === '/api/v1/venues/coverage' ||
      /^\/api\/v1\/bookings\/[^/]+\/attendance-summary$/.test(pathname),
  },
  {
    slice: 'safetySosApi',
    routePrefixes: ['/api/v1/safety/'],
    matchesPathname: (pathname) => pathname.startsWith('/api/v1/safety/'),
  },
];

export function extractPathname(rawUrl: string | undefined): string {
  try {
    return new URL(rawUrl ?? '/', 'http://127.0.0.1').pathname;
  } catch {
    const raw = rawUrl ?? '/';
    const qIdx = raw.indexOf('?');
    return qIdx >= 0 ? raw.slice(0, qIdx) : raw;
  }
}

export function matchHubSliceDescriptor(pathname: string): HubSliceRouteDescriptor | null {
  for (const descriptor of V4_HUB_SLICE_DESCRIPTORS) {
    if (descriptor.matchesPathname(pathname)) {
      return descriptor;
    }
  }
  return null;
}

export function sendSliceNotMounted(res: ServerResponse, slice: HubSliceKey): void {
  const payload = JSON.stringify({
    ok: false,
    error: 'SLICE_NOT_MOUNTED',
    code: 'SLICE_NOT_MOUNTED',
    slice,
    message: `Optional hub slice "${slice}" is not mounted in this runtime.`,
  });
  res.statusCode = 503;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(payload);
}

export interface HubSliceMountAudit {
  readonly mounted: readonly HubSliceKey[];
  readonly missing: readonly HubSliceKey[];
}

export function auditHubSliceMountState(handlers: HubSliceHandlers): HubSliceMountAudit {
  const mounted: HubSliceKey[] = [];
  const missing: HubSliceKey[] = [];
  for (const key of HUB_SLICE_KEYS) {
    if (typeof handlers[key] === 'function') {
      mounted.push(key);
    } else {
      missing.push(key);
    }
  }
  return { mounted, missing };
}

export interface V4HubMountDispatcher {
  readonly dispatch: (
    req: IncomingMessage,
    res: ServerResponse,
    ctx: HubSliceContext
  ) => Promise<boolean>;
  readonly audit: () => HubSliceMountAudit;
  readonly isMounted: (slice: HubSliceKey) => boolean;
}

export function createV4HubMountDispatcher(
  handlers: HubSliceHandlers = {}
): V4HubMountDispatcher {
  return {
    async dispatch(
      req: IncomingMessage,
      res: ServerResponse,
      ctx: HubSliceContext
    ): Promise<boolean> {
      const pathname = extractPathname(req.url);
      const descriptor = matchHubSliceDescriptor(pathname);
      if (!descriptor) {
        return false;
      }
      const handler = handlers[descriptor.slice];
      if (typeof handler !== 'function') {
        sendSliceNotMounted(res, descriptor.slice);
        return true;
      }
      return Boolean(await handler(req, res, ctx));
    },
    audit: () => auditHubSliceMountState(handlers),
    isMounted: (slice: HubSliceKey) => typeof handlers[slice] === 'function',
  };
}
