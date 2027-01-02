/**
 * [V4-PENDING-PAGINATION] One limit contract for the three pending surfaces.
 *
 * Before this module existed, each pending router carried its own copy of the limit parser and the three
 * copies had silently diverged on the two axes that clients actually observe:
 *
 *   | surface | above-max (`?limit=101`)            | error code for a bad limit |
 *   | ------- | ----------------------------------- | -------------------------- |
 *   | BUYER   | clamp to 100 (`Math.min`)           | `INVALID_LIMIT`            |
 *   | AGENCY  | clamp to 100 (`Math.min`)           | `INVALID_LIMIT`            |
 *   | WORKER  | reject `400`                        | `INVALID_PAGINATION`       |
 *
 * The divergence is drift, not design. The repository's canonical shared helpers —
 * `server/keyset.ts:163-169` and `server/v4PaginationCursorCodec.ts:347+` — already define the house
 * convention as *clamp to the ceiling and report `INVALID_LIMIT`*, and two of the three pending routers
 * follow it. Only the WORKER router deviated; its `server/v4PendingWorkerApi.test.ts` loop
 * (`['0','-1','101','abc','2.5'] -> INVALID_PAGINATION`) pinned the deviation rather than a contract, and no
 * test or UI surface depends on rejecting an over-max limit (every `limit: 250`/`limit: 500` literal in the
 * repo is inside `src/domain/domain.test.ts`, exercising a query-string builder, not a live call).
 *
 * Why clamping is the safe side to land on: it can only ever return *fewer* rows than requested, so it
 * cannot widen a read scope or increase load — the opposite of widening a security tolerance to make a test
 * pass. Rejecting is not unsafe either, but a contract must pick one, and picking the majority/canonical
 * behaviour keeps one shared parser instead of three.
 *
 * Deliberately NOT unified: cursor handling. The three surfaces encode genuinely different cursor payloads
 * (BUYER `{t,id}`, AGENCY `{t,id,d,tn}` tenant+destination bound, WORKER `{ts,id}`), so a shared cursor codec
 * would be a false abstraction. Each router keeps its own cursor validation; only the limit axis is shared.
 */

/** Canonical pagination ceiling for every pending surface. */
export const PENDING_MAX_LIMIT = 100 as const;
/** Canonical page size when the caller omits `limit`. */
export const PENDING_DEFAULT_LIMIT = 25 as const;

export type PendingLimitParseResult =
  | { readonly ok: true; readonly limit: number }
  | { readonly ok: false; readonly code: 'INVALID_LIMIT'; readonly error: string };

/**
 * Parse and bound the `limit` query parameter.
 *
 * Accepts only ASCII digits, so `+5`, ` 5 `, `5.0`, `1e2`, `-1` and `abc` all fail closed; that is stricter
 * than `Number()` alone and matches `server/keyset.ts`. A value above `maxLimit` is clamped, never rejected.
 */
export function parsePendingLimit(
  raw: string | null | undefined,
  opts: { readonly defaultLimit?: number; readonly maxLimit?: number } = {}
): PendingLimitParseResult {
  const defaultLimit = opts.defaultLimit ?? PENDING_DEFAULT_LIMIT;
  const maxLimit = opts.maxLimit ?? PENDING_MAX_LIMIT;

  if (raw === null || raw === undefined || raw.trim() === '') {
    return { ok: true, limit: defaultLimit };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, code: 'INVALID_LIMIT', error: 'limit must be a positive integer' };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) {
    // Digits only, but not representable (e.g. `?limit=99999999999999999999`). `server/keyset.ts` also fails
    // closed here rather than clamping, and clamping would be worse: it would turn an obviously bogus request
    // into a silent 100-row page. The message says "positive integer" rather than "at least 1" because the
    // value is not expressible as an integer in this runtime, not too small.
    return { ok: false, code: 'INVALID_LIMIT', error: PENDING_LIMIT_ERROR_MESSAGES.nonNumeric };
  }
  if (parsed < 1) {
    return { ok: false, code: 'INVALID_LIMIT', error: PENDING_LIMIT_ERROR_MESSAGES.belowMin };
  }
  return { ok: true, limit: Math.min(parsed, maxLimit) };
}

/**
 * The exact `error` strings this contract emits, exported so guards and tests assert the vocabulary instead of
 * re-typing it and drifting from the product.
 */
export const PENDING_LIMIT_ERROR_MESSAGES = Object.freeze({
  nonNumeric: 'limit must be a positive integer',
  belowMin: 'limit must be at least 1',
} as const);
