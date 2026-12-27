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

export type KeysetPgType = 'timestamptz' | 'bigint' | 'int' | 'date' | 'uuid' | 'text';

export interface KeysetColumnSpec {
  /** Safe static SQL expression (e.g. `created_at` or `q.quoted_rate_paise`). */
  sqlExpr: string;
  /** Safe static PostgreSQL cast type (e.g. `timestamptz`, `bigint`, `int`, `date`, `uuid`, `text`). */
  pgType: KeysetPgType;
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

const PG_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const PG_INT_REGEX = /^-?\d+$/;
// Accepts ISO-8601 and PostgreSQL `timestamptz::text` outputs (microsecond precision + offset)
const PG_TIMESTAMPTZ_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/;

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidCursorValueForPgType(value: string, pgType: KeysetPgType): boolean {
  switch (pgType) {
    case 'uuid':
      return STRICT_UUID_REGEX.test(value);
    case 'bigint':
    case 'int': {
      if (!PG_INT_REGEX.test(value)) return false;
      try {
        BigInt(value);
        return true;
      } catch {
        return false;
      }
    }
    case 'date': {
      if (!PG_DATE_REGEX.test(value)) return false;
      const [y, m, d] = value.split('-').map(Number);
      return isValidCalendarDate(y, m, d);
    }
    case 'timestamptz': {
      const m = PG_TIMESTAMPTZ_REGEX.exec(value);
      if (!m) return false;
      const y = Number(m[1]);
      const mo = Number(m[2]);
      const d = Number(m[3]);
      const hh = Number(m[4]);
      const mm = Number(m[5]);
      const ss = Number(m[6]);
      if (!isValidCalendarDate(y, mo, d)) return false;
      if (hh > 23 || mm > 59 || ss > 59) return false;
      const tz = m[8];
      if (tz !== 'Z') {
        const cleanTz = tz.slice(1).replace(':', '');
        const tzH = Number(cleanTz.slice(0, 2));
        const tzM = cleanTz.length === 4 ? Number(cleanTz.slice(2, 4)) : 0;
        if (tzH > 15 || tzM > 59) return false;
      }
      return true;
    }
    case 'text':
      return value.length >= 1 && value.length <= 128 && !value.includes('\u0000');
  }
}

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
  expectedSortKey: string,
  expectedPgType?: KeysetPgType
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
  if (expectedPgType && !isValidCursorValueForPgType(checked.data.v, expectedPgType)) {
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
    const decoded = decodeKeysetCursor(rawCursor, rawSort, spec.pgType);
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
