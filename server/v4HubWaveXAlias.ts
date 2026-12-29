/**
 * Standalone additive route-alias helper exposing `waveXApi` under `/api/v1/wave-x/*`
 * while preserving the existing `/api/wave-x/*` legacy prefix with zero breaking changes.
 *
 * Security invariants:
 *   - Fails closed with HTTP 503 `{ ok: false, error: 'SLICE_NOT_MOUNTED', code: 'SLICE_NOT_MOUNTED' }`
 *     whenever the optional `waveXApi` handler is unmounted.
 *   - Zero mock 200 fallbacks.
 *   - Strictly scoped to the 4 authenticated application roles (ADMIN, BUYER, AGENCY, WORKER).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { WaveXApiContext } from './waveXApi';

export const WAVE_X_LEGACY_PREFIX = '/api/wave-x/';
export const WAVE_X_V1_ALIAS_PREFIX = '/api/v1/wave-x/';

export type WaveXHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveXApiContext
) => Promise<boolean> | boolean;

export interface WaveXAliasRewriteResult {
  readonly matched: boolean;
  readonly isV1Alias: boolean;
  readonly rewrittenUrl: string;
}

export function rewriteWaveXAliasUrl(
  rawUrl: string | undefined
): WaveXAliasRewriteResult {
  const input = rawUrl ?? '/';
  let parsed: URL;
  try {
    parsed = new URL(input, 'http://127.0.0.1');
  } catch {
    return { matched: false, isV1Alias: false, rewrittenUrl: input };
  }

  const { pathname, search } = parsed;
  if (pathname.startsWith(WAVE_X_V1_ALIAS_PREFIX)) {
    const subPath = pathname.slice(WAVE_X_V1_ALIAS_PREFIX.length);
    return {
      matched: true,
      isV1Alias: true,
      rewrittenUrl: `${WAVE_X_LEGACY_PREFIX}${subPath}${search}`,
    };
  }
  if (pathname.startsWith(WAVE_X_LEGACY_PREFIX)) {
    return {
      matched: true,
      isV1Alias: false,
      rewrittenUrl: `${pathname}${search}`,
    };
  }
  return { matched: false, isV1Alias: false, rewrittenUrl: input };
}

function sendWaveXNotMounted(res: ServerResponse): void {
  res.statusCode = 503;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(
    JSON.stringify({
      ok: false,
      error: 'SLICE_NOT_MOUNTED',
      code: 'SLICE_NOT_MOUNTED',
      slice: 'waveXApi',
      message: 'waveXApi handler is not mounted in this runtime.',
    })
  );
}

/**
 * Routes both `/api/v1/wave-x/*` (aliased cleanly to `/api/wave-x/*`) and legacy `/api/wave-x/*`
 * through the supplied `waveXApi` handler, failing closed with 503 if unmounted.
 */
export async function handleWaveXWithV1Alias(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: WaveXApiContext,
  handler?: WaveXHandler
): Promise<boolean> {
  const rewrite = rewriteWaveXAliasUrl(req.url);
  if (!rewrite.matched) {
    return false;
  }

  if (typeof handler !== 'function') {
    sendWaveXNotMounted(res);
    return true;
  }

  if (!rewrite.isV1Alias) {
    return Boolean(await handler(req, res, ctx));
  }

  const originalUrl = req.url;
  req.url = rewrite.rewrittenUrl;
  try {
    return Boolean(await handler(req, res, ctx));
  } finally {
    req.url = originalUrl;
  }
}

export function createWaveXAliasRouter(handler?: WaveXHandler) {
  return (req: IncomingMessage, res: ServerResponse, ctx: WaveXApiContext): Promise<boolean> =>
    handleWaveXWithV1Alias(req, res, ctx, handler);
}
