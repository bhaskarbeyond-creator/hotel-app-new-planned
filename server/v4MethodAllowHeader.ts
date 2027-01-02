import type { ServerResponse } from 'node:http';

/**
 * [V4-ALLOW-R1] RFC 9110 §15.5.6 helper shared by every secondary router in this process.
 *
 * RFC 9110 §15.5.6 requires that a `405 Method Not Allowed` response **must** generate an `Allow` header
 * listing the methods supported by the target resource. Historically only `server/index.ts` (top-level
 * guards) and `server/productApi.ts` (legacy families) advertised it; the ~170 `405` sites inside the
 * delegated routers answered bare `405` envelopes. This module gives those sites one explicit, typed call
 * so the contract test can prove the header exists without relying on the entry-level safety net.
 *
 * `server/v4RouterMethodAllowContract.test.ts` boots the real server and asserts, over a socket, that every
 * family reachable here answers `405` with an accurate `Allow` value.
 */

/** Canonical ordering used when emitting `Allow` (stable, human-readable, matches IANA registration order). */
export const HTTP_METHOD_ORDER = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
export type HttpMethod = (typeof HTTP_METHOD_ORDER)[number];

const KNOWN = new Set<string>(HTTP_METHOD_ORDER);

/**
 * Normalise a method list into the comma-separated field value RFC 9110 §12.5.5 expects:
 * uppercase, de-duplicated, canonically ordered, single-space separated.
 * Throws on an unknown verb — an invented verb is worse than no header, because clients cache `Allow`.
 */
export function methodAllowHeaderValue(methods: readonly string[]): string {
  const cleaned = new Set<string>();
  for (const raw of methods) {
    const m = String(raw).toUpperCase();
    if (!KNOWN.has(m)) {
      throw new TypeError(`methodAllowHeaderValue: unsupported HTTP method "${raw}"`);
    }
    cleaned.add(m);
  }
  if (cleaned.size === 0) {
    throw new TypeError('methodAllowHeaderValue: empty allow list (a 405 must advertise at least one method)');
  }
  return HTTP_METHOD_ORDER.filter((m) => cleaned.has(m)).join(', ');
}

/**
 * Advertise the accepted methods for the resource a handler is about to reject with `405`.
 * Idempotent and order-independent: if a caller already set `Allow`, the existing value is preserved
 * (the more specific site wins) rather than overwritten.
 */
export function setMethodAllowHeader(res: ServerResponse, methods: readonly string[]): void {
  if (res.hasHeader('Allow')) return;
  res.setHeader('Allow', methodAllowHeaderValue(methods));
}
