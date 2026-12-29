/**
 * Additive V4 Hub index wiring adapter composing:
 *   - `/api/v1/wave-x/*` and legacy `/api/wave-x/*` via `v4HubWaveXAlias`
 *   - `/api/v1/finance-controls/*` (`financeControlsHandler`)
 *   - `/api/v1/reports-exports/*` (`reportsExportsHandler`)
 *   - `/api/v1/ext-038/*` (`remainingOps038Handler`)
 *   - Fallback delegation to `baseHandler` for all other routes
 *
 * Security invariants:
 *   - Unmounted optional slice handlers ALWAYS fail closed with HTTP 503
 *     `{ ok: false, error: 'SLICE_NOT_MOUNTED', code: 'SLICE_NOT_MOUNTED' }`
 *     and never emit synthetic 200 mock responses.
 *   - Strictly scoped to the 4 authenticated application roles (ADMIN, BUYER, AGENCY, WORKER).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  extractPathname,
  sendSliceNotMounted,
  type HubSliceContext,
  type HubSliceHandler,
  type HubSliceKey,
} from './v4HubMountHelper';
import {
  handleWaveXWithV1Alias,
  rewriteWaveXAliasUrl,
  type WaveXHandler,
} from './v4HubWaveXAlias';

export const UNIFIED_HUB_SLICE_PREFIXES = {
  waveXV1Alias: '/api/v1/wave-x/',
  waveXLegacy: '/api/wave-x/',
  financeControls: '/api/v1/finance-controls',
  reportsExports: '/api/v1/reports-exports',
  remainingOps038: '/api/v1/ext-038',
} as const;

export type UnifiedHubBaseHandler<C extends HubSliceContext = HubSliceContext> = (
  req: IncomingMessage,
  res: ServerResponse,
  ctx: C
) => Promise<boolean | void> | boolean | void;

export interface UnifiedHubDispatcherOptions<C extends HubSliceContext = HubSliceContext> {
  readonly baseHandler: UnifiedHubBaseHandler<C>;
  readonly waveXHandler?: WaveXHandler;
  readonly financeControlsHandler?: HubSliceHandler<C>;
  readonly reportsExportsHandler?: HubSliceHandler<C>;
  readonly remainingOps038Handler?: HubSliceHandler<C>;
  readonly defaultContext?: C;
}

export type UnifiedHubDispatcher<C extends HubSliceContext = HubSliceContext> = (
  req: IncomingMessage,
  res: ServerResponse,
  ctx?: C
) => Promise<boolean>;

type OptionalSliceHandlerKey =
  | 'financeControlsHandler'
  | 'reportsExportsHandler'
  | 'remainingOps038Handler';

interface OptionalSliceRouteSpec {
  readonly slice: HubSliceKey;
  readonly prefix: string;
  readonly handlerKey: OptionalSliceHandlerKey;
}

const OPTIONAL_SLICE_ROUTES: readonly OptionalSliceRouteSpec[] = [
  {
    slice: 'financeControlsApi',
    prefix: UNIFIED_HUB_SLICE_PREFIXES.financeControls,
    handlerKey: 'financeControlsHandler',
  },
  {
    slice: 'v4ReportsExportsApi',
    prefix: UNIFIED_HUB_SLICE_PREFIXES.reportsExports,
    handlerKey: 'reportsExportsHandler',
  },
  {
    slice: 'remainingOps038Api',
    prefix: UNIFIED_HUB_SLICE_PREFIXES.remainingOps038,
    handlerKey: 'remainingOps038Handler',
  },
];

function matchesPrefixBoundary(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function failClosedSliceNotMounted(res: ServerResponse, slice: HubSliceKey): true {
  if (!res.headersSent) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
  }
  sendSliceNotMounted(res, slice);
  return true;
}

/**
 * Composes an isolated V4 Hub route dispatcher without modifying `server/index.ts`.
 * Mounted optional slices delegate directly; unmounted optional slices fail closed with 503.
 */
export function createUnifiedHubDispatcher<C extends HubSliceContext = HubSliceContext>(
  options: UnifiedHubDispatcherOptions<C>
): UnifiedHubDispatcher<C> {
  return async (req: IncomingMessage, res: ServerResponse, ctx?: C): Promise<boolean> => {
    const resolvedCtx = (ctx ?? options.defaultContext) as C;
    const pathname = extractPathname(req.url);

    // 1. Wave X v1 alias (/api/v1/wave-x/*) + legacy prefix (/api/wave-x/*)
    const waveXMatch = rewriteWaveXAliasUrl(req.url);
    if (waveXMatch.matched) {
      if (typeof options.waveXHandler !== 'function') {
        if (!res.headersSent) {
          res.setHeader('X-Content-Type-Options', 'nosniff');
        }
        return handleWaveXWithV1Alias(req, res, resolvedCtx, undefined);
      }
      const handled = await handleWaveXWithV1Alias(req, res, resolvedCtx, options.waveXHandler);
      if (handled || res.writableEnded) {
        return true;
      }
      const baseResult = await options.baseHandler(req, res, resolvedCtx);
      return Boolean(baseResult || res.writableEnded);
    }

    // 2. Remaining 3 isolated slice prefixes (/api/v1/finance-controls/*, /api/v1/reports-exports/*, /api/v1/ext-038/*)
    for (const spec of OPTIONAL_SLICE_ROUTES) {
      if (!matchesPrefixBoundary(pathname, spec.prefix)) {
        continue;
      }
      const handler = options[spec.handlerKey];
      if (typeof handler !== 'function') {
        return failClosedSliceNotMounted(res, spec.slice);
      }
      const handled = await handler(req, res, resolvedCtx);
      if (handled || res.writableEnded) {
        return true;
      }
      const baseResult = await options.baseHandler(req, res, resolvedCtx);
      return Boolean(baseResult || res.writableEnded);
    }

    // 3. All other routes delegate untouched to baseHandler
    const baseResult = await options.baseHandler(req, res, resolvedCtx);
    return Boolean(baseResult || res.writableEnded);
  };
}
