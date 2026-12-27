/**
 * AtithiOps V14.53 — Opaque Keyset Pagination Helper (`server/keyset.ts`)
 *
 * Security invariants:
 *   - Strict allowlist of sortable columns (never interpolates untrusted SQL identifiers).
 *   - Opaque base64url cursor validated fail-closed via `zod/mini`.
 *   - Deterministic `(sort_col, id)` tuple tie-breaking prevents duplicates/skips across pages.
 *   - Server-side `limit` strictly clamped to `1..100` (default `25`).
 */

import * as z from 'zod/mini';
import { STRICT_UUID_REGEX } from './db';

export const DEFAULT_KEYSET_LIMIT = 25;
export const MAX_KEYSET_LIMIT = 100;

export type SortDirection = 'asc' | 'desc';

export interface KeysetColumnSpec {
  /** Safe static SQL expression (e.g. `created_at` or `q.quoted_rate_paise`). */
  sqlExpr: string;
  /** Safe static PostgreSQL cast type (e.g. `timestamptz`, `bigint`, `date`, `text`). */
  pgType: 'timestamptz' | 'bigint' | 'date' | 'text';
  defaultDir: SortDirection;
}

export interface KeysetCursorPayload {
  c: string;
  v: string;
  id: string;
}

const cursorPayloadSchema = z.strictObject({
  c: z.string().check(z.minLength(1), z.maxLength(64)),
  v: z.string().check(z.minLength(1), z.maxLength(128)),
  id: z.string().check(z.refine((v) => STRICT_UUID_REGEX.test(v))),
});

export function encodeKeysetCursor(sortKey: string, value: string | number | Date, id: string): string {
  const strVal =
    value instanceof Date ? value.toISOString() : String(value);
  const payload: KeysetCursorPayload = {
    c: sortKey,
    v: strVal,
    id: id.toLowerCase(),
  };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeKeysetCursor(
  rawCursor: string,
  expectedSortKey: string
): { ok: true; cursor: KeysetCursorPayload } | { ok: false; code: 'INVALID_CURSOR' } {
  if (!rawCursor || rawCursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(rawCursor)) {
    return { ok: false, code: 'INVALID_CURSOR' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(rawCursor, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, code: 'INVALID_CURSOR' };
  }
  const checked = cursorPayloadSchema.safeParse(parsed);
  if (!checked.success || checked.data.c !== expectedSortKey) {
    return { ok: false, code: 'INVALID_CURSOR' };
  }
  return { ok: true, cursor: { ...checked.data, id: checked.data.id.toLowerCase() } };
}

export interface ParsedKeysetParams {
  sortKey: string;
  spec: KeysetColumnSpec;
  direction: SortDirection;
  limit: number;
  cursor: KeysetCursorPayload | null;
}

export function parseKeysetParams(
  searchParams: URLSearchParams,
  allowlist: Readonly<Record<string, KeysetColumnSpec>>,
  defaultSortKey: string
):
  | { ok: true; params: ParsedKeysetParams }
  | { ok: false; code: 'INVALID_SORT' | 'INVALID_LIMIT' | 'INVALID_CURSOR'; error: string } {
  const rawSort = searchParams.get('sort')?.trim() || defaultSortKey;
  if (!Object.prototype.hasOwnProperty.call(allowlist, rawSort)) {
    return { ok: false, code: 'INVALID_SORT', error: 'Requested sort column is not permitted' };
  }
  const spec = allowlist[rawSort];
  const rawDir = searchParams.get('dir')?.trim().toLowerCase();
  let direction: SortDirection = spec.defaultDir;
  if (rawDir === 'asc' || rawDir === 'desc') {
    direction = rawDir;
  } else if (rawDir !== undefined && rawDir !== '') {
    return { ok: false, code: 'INVALID_SORT', error: 'Sort direction must be asc or desc' };
  }

  let limit = DEFAULT_KEYSET_LIMIT;
  const rawLimit = searchParams.get('limit')?.trim();
  if (rawLimit !== undefined && rawLimit !== '') {
    if (!/^\d+$/.test(rawLimit)) {
      return { ok: false, code: 'INVALID_LIMIT', error: 'limit must be a positive integer' };
    }
    const n = Number(rawLimit);
    if (!Number.isSafeInteger(n) || n < 1) {
      return { ok: false, code: 'INVALID_LIMIT', error: 'limit must be at least 1' };
    }
    limit = Math.min(n, MAX_KEYSET_LIMIT);
  }

  const rawCursor = searchParams.get('cursor')?.trim();
  let cursor: KeysetCursorPayload | null = null;
  if (rawCursor) {
    const decoded = decodeKeysetCursor(rawCursor, rawSort);
    if (!decoded.ok) {
      return { ok: false, code: 'INVALID_CURSOR', error: 'Invalid pagination cursor' };
    }
    cursor = decoded.cursor;
  }

  return { ok: true, params: { sortKey: rawSort, spec, direction, limit, cursor } };
}

export function buildKeysetClause(
  params: ParsedKeysetParams,
  idSqlExpr: string,
  nextParamIdx: number
): { predicateSql: string; orderBySql: string; values: unknown[] } {
  const dirSql = params.direction === 'asc' ? 'ASC' : 'DESC';
  const op = params.direction === 'asc' ? '>' : '<';
  const orderBySql = `ORDER BY ${params.spec.sqlExpr} ${dirSql}, ${idSqlExpr} ${dirSql}`;
  if (!params.cursor) {
    return { predicateSql: 'TRUE', orderBySql, values: [] };
  }
  const pVal = `$${nextParamIdx}::${params.spec.pgType}`;
  const pId = `$${nextParamIdx + 1}::uuid`;
  return {
    predicateSql: `(${params.spec.sqlExpr}, ${idSqlExpr}) ${op} (${pVal}, ${pId})`,
    orderBySql,
    values: [params.cursor.v, params.cursor.id],
  };
}
