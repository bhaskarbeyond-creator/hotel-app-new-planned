/**
 * Reusable PostgreSQL Runtime Role, Identifier, Keyset Pagination, and Export Digest Security Guards.
 *
 * Four security pillars:
 *   1. `assertNonPrivilegedAppRole` — blocks `postgres`, `superuser`, `rolsuper`, `rolbypassrls`,
 *      and migration-owner roles at runtime (`503 DB_ROLE_UNSAFE`).
 *   2. `assertSafePgIdentifier` — strict PostgreSQL identifier allowlist preventing dynamic SQL injection.
 *   3. `buildKeysetCursor` & `parseKeysetCursor` — bounded opaque `(createdAtIso, id)` keyset
 *      cursor helpers rejecting malformed/oversized cursors (`400 INVALID_CURSOR`; zero OFFSET scans).
 *   4. `computeExportSnapshotSha256` & `verifySnapshotDigest` — canonical JSON SHA-256 hashing and
 *      constant-time `timingSafeEqual` verification (`409 DIGEST_MISMATCH` helper included).
 *
 * Strictly scoped to the 4 authenticated application roles (ADMIN, BUYER, AGENCY, WORKER).
 */
import crypto from 'node:crypto';
import { STRICT_UUID_REGEX } from './db';

export const MAX_KEYSET_CURSOR_BYTES = 256;
export const PG_IDENTIFIER_REGEX = /^[a-z_][a-z0-9_]{0,62}$/;
export const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;
export const SNAPSHOT_DIGEST_MISMATCH_STATUS = 409 as const;
export const SNAPSHOT_DIGEST_MISMATCH_CODE = 'DIGEST_MISMATCH' as const;

export class DbSecurityGuardError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'DbSecurityGuardError';
    this.status = status;
    this.code = code;
  }
}

export interface PgRoleInspectionInput {
  readonly currentUser: string;
  readonly rolsuper?: boolean;
  readonly rolbypassrls?: boolean;
}

const FORBIDDEN_PRIVILEGED_ROLES = new Set([
  'postgres',
  'superuser',
  'rds_superuser',
  'cloudsqlsuperuser',
  'azure_pg_admin',
  'supabase_admin',
  'atithi_migrator',
  'app_migrator',
  'migrator',
  'migration_owner',
  'schema_owner',
  'db_owner',
  'owner',
  'pg_database_owner',
  'root',
  'admin',
]);

const FORBIDDEN_ROLE_SUBSTRING_REGEX =
  /(?:postgres|superuser|migrator|migration|_owner$|^owner$)/i;

/**
 * Verifies the active PostgreSQL session role is strictly non-privileged (`!rolsuper`, `!rolbypassrls`,
 * never `postgres`, `superuser`, or migration-owner roles). Fails closed with `503 DB_ROLE_UNSAFE`.
 */
export function assertNonPrivilegedAppRole(
  roleOrInfo: string | PgRoleInspectionInput
): string {
  const currentUserRaw =
    typeof roleOrInfo === 'string' ? roleOrInfo : roleOrInfo?.currentUser;
  const currentUser = typeof currentUserRaw === 'string' ? currentUserRaw.trim() : '';

  if (!currentUser || !PG_IDENTIFIER_REGEX.test(currentUser.toLowerCase())) {
    throw new DbSecurityGuardError(
      503,
      'DB_ROLE_UNSAFE',
      'Database session role missing or invalid; fail-closed 503.'
    );
  }

  if (typeof roleOrInfo === 'object' && roleOrInfo !== null) {
    if (roleOrInfo.rolsuper === true || roleOrInfo.rolbypassrls === true) {
      throw new DbSecurityGuardError(
        503,
        'DB_ROLE_UNSAFE',
        'Privileged PostgreSQL superuser/BYPASSRLS role rejected at runtime.'
      );
    }
  }

  const normalized = currentUser.toLowerCase();
  if (
    FORBIDDEN_PRIVILEGED_ROLES.has(normalized) ||
    FORBIDDEN_ROLE_SUBSTRING_REGEX.test(normalized)
  ) {
    throw new DbSecurityGuardError(
      503,
      'DB_ROLE_UNSAFE',
      `Privileged or migration-owner role "${currentUser}" is forbidden at runtime.`
    );
  }

  return currentUser;
}

/**
 * Validates a PostgreSQL identifier against `^[a-z_][a-z0-9_]{0,62}$` and an optional allowlist.
 * Fails closed on any injection characters, whitespace, dots, quotes, or oversized names.
 */
export function assertSafePgIdentifier(
  name: string,
  allowlist?: ReadonlySet<string> | readonly string[]
): string {
  if (typeof name !== 'string' || !PG_IDENTIFIER_REGEX.test(name)) {
    throw new DbSecurityGuardError(
      400,
      'INVALID_PG_IDENTIFIER',
      'PostgreSQL identifier failed strict allowlist validation.'
    );
  }
  if (allowlist) {
    const allowed = Array.isArray(allowlist) ? new Set(allowlist) : allowlist;
    if (!(allowed as ReadonlySet<string>).has(name)) {
      throw new DbSecurityGuardError(
        400,
        'INVALID_PG_IDENTIFIER',
        `PostgreSQL identifier "${name}" is not permitted by allowlist.`
      );
    }
  }
  return name;
}

export interface KeysetCursorInput {
  readonly createdAtIso: string;
  readonly id: string;
}

export interface KeysetCursorData {
  readonly createdAtIso: string;
  readonly id: string;
}

const ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function normalizeIsoTimestamp(isoString: string): string | null {
  if (typeof isoString !== 'string' || !ISO_TIMESTAMP_REGEX.test(isoString)) {
    return null;
  }
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) {
    return null;
  }
  // Verify calendar validity (e.g. reject 2026-02-31)
  const parsed = new Date(ms);
  const year = Number(isoString.slice(0, 4));
  const month = Number(isoString.slice(5, 7));
  const day = Number(isoString.slice(8, 10));
  if (
    parsed.getUTCFullYear() !== year &&
    Math.abs(parsed.getUTCFullYear() - year) > 1
  ) {
    return null;
  }
  const monthCheck = new Date(`${isoString.slice(0, 10)}T00:00:00Z`);
  if (
    monthCheck.getUTCFullYear() !== year ||
    monthCheck.getUTCMonth() + 1 !== month ||
    monthCheck.getUTCDate() !== day
  ) {
    return null;
  }
  return isoString;
}

/**
 * Builds a bounded opaque `base64url` keyset cursor `(createdAtIso, id)` for index-backed pagination.
 */
export function buildKeysetCursor(input: KeysetCursorInput): string {
  const validIso = normalizeIsoTimestamp(input?.createdAtIso);
  if (!validIso) {
    throw new DbSecurityGuardError(
      400,
      'INVALID_CURSOR',
      'Cursor createdAtIso must be a valid ISO-8601 timestamp.'
    );
  }
  if (typeof input?.id !== 'string' || !STRICT_UUID_REGEX.test(input.id)) {
    throw new DbSecurityGuardError(
      400,
      'INVALID_CURSOR',
      'Cursor id must be a valid strict UUID.'
    );
  }

  const payload = JSON.stringify({
    createdAtIso: validIso,
    id: input.id.toLowerCase(),
  });
  const encoded = Buffer.from(payload, 'utf8').toString('base64url');
  if (encoded.length > MAX_KEYSET_CURSOR_BYTES) {
    throw new DbSecurityGuardError(
      400,
      'INVALID_CURSOR',
      'Encoded keyset cursor exceeds maximum allowed byte budget.'
    );
  }
  return encoded;
}

/**
 * Validates and decodes a bounded opaque `base64url` keyset cursor.
 * Rejects malformed, oversized, tampered, or extra-key cursors with `400 INVALID_CURSOR`.
 */
export function parseKeysetCursor(cursor: string): KeysetCursorData {
  if (
    typeof cursor !== 'string' ||
    cursor.length === 0 ||
    cursor.length > MAX_KEYSET_CURSOR_BYTES ||
    !/^[A-Za-z0-9_-]+$/.test(cursor)
  ) {
    throw new DbSecurityGuardError(400, 'INVALID_CURSOR', 'Malformed or oversized pagination cursor.');
  }

  let parsed: unknown;
  try {
    const decodedJson = Buffer.from(cursor, 'base64url').toString('utf8');
    parsed = JSON.parse(decodedJson);
  } catch {
    throw new DbSecurityGuardError(400, 'INVALID_CURSOR', 'Cursor could not be decoded.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new DbSecurityGuardError(400, 'INVALID_CURSOR', 'Invalid cursor structure.');
  }

  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.length !== 2 || keys[0] !== 'createdAtIso' || keys[1] !== 'id') {
    throw new DbSecurityGuardError(400, 'INVALID_CURSOR', 'Unexpected keys in pagination cursor.');
  }

  const createdAtIso = record.createdAtIso;
  const id = record.id;
  if (
    typeof createdAtIso !== 'string' ||
    !normalizeIsoTimestamp(createdAtIso) ||
    typeof id !== 'string' ||
    !STRICT_UUID_REGEX.test(id)
  ) {
    throw new DbSecurityGuardError(400, 'INVALID_CURSOR', 'Invalid cursor timestamp or UUID.');
  }

  return {
    createdAtIso,
    id: id.toLowerCase(),
  };
}

function canonicalizeValue(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : canonicalizeValue(item)));
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const prop = obj[key];
    if (prop !== undefined && typeof prop !== 'function' && typeof prop !== 'symbol') {
      sorted[key] = canonicalizeValue(prop);
    }
  }
  return sorted;
}

export function canonicalJsonStringify(canonicalPayload: unknown): string {
  return JSON.stringify(canonicalizeValue(canonicalPayload));
}

/**
 * Computes deterministic SHA-256 hex digest over a canonicalized JSON representation
 * of `canonicalPayload` (key-order independent).
 */
export function computeExportSnapshotSha256(canonicalPayload: unknown): string {
  const canonicalJson = canonicalJsonStringify(canonicalPayload);
  return crypto.createHash('sha256').update(canonicalJson, 'utf8').digest('hex');
}

/**
 * Constant-time verification of two 64-character SHA-256 hex digests.
 * Returns `false` on any tamper or malformed digest (`409 DIGEST_MISMATCH` via `assertSnapshotDigest`).
 */
export function verifySnapshotDigest(expected: string, actual: string): boolean {
  if (
    typeof expected !== 'string' ||
    typeof actual !== 'string' ||
    !SHA256_HEX_REGEX.test(expected) ||
    !SHA256_HEX_REGEX.test(actual)
  ) {
    return false;
  }
  const expectedBuf = Buffer.from(expected.toLowerCase(), 'hex');
  const actualBuf = Buffer.from(actual.toLowerCase(), 'hex');
  if (expectedBuf.length !== 32 || actualBuf.length !== 32) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function assertSnapshotDigest(expected: string, actual: string): void {
  if (!verifySnapshotDigest(expected, actual)) {
    throw new DbSecurityGuardError(
      SNAPSHOT_DIGEST_MISMATCH_STATUS,
      SNAPSHOT_DIGEST_MISMATCH_CODE,
      'Export snapshot SHA-256 digest mismatch.'
    );
  }
}
