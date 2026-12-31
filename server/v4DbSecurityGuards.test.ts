import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DbSecurityGuardError,
  SNAPSHOT_DIGEST_MISMATCH_CODE,
  SNAPSHOT_DIGEST_MISMATCH_STATUS,
  assertNonPrivilegedAppRole,
  assertSafePgIdentifier,
  assertSnapshotDigest,
  buildKeysetCursor,
  computeExportSnapshotSha256,
  parseKeysetCursor,
  verifySnapshotDigest,
} from './v4DbSecurityGuards';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

test('[PACK-W18-01] assertNonPrivilegedAppRole rejects postgres, superuser, BYPASSRLS, and migration-owner roles with 503 DB_ROLE_UNSAFE', () => {
  assert.equal(assertNonPrivilegedAppRole('app_runtime'), 'app_runtime');
  assert.equal(
    assertNonPrivilegedAppRole({
      currentUser: 'atithi_app_runtime',
      rolsuper: false,
      rolbypassrls: false,
    }),
    'atithi_app_runtime'
  );

  const dangerousRoles = [
    'postgres',
    'POSTGRES',
    'superuser',
    'rds_superuser',
    'cloudsqlsuperuser',
    'atithi_migrator',
    'app_migrator',
    'migration_owner',
    'schema_owner',
    '',
    'app_runtime; DROP ROLE',
  ];

  for (const role of dangerousRoles) {
    assert.throws(
      () => assertNonPrivilegedAppRole(role),
      (err: unknown) =>
        err instanceof DbSecurityGuardError &&
        err.status === 503 &&
        err.code === 'DB_ROLE_UNSAFE',
      `Expected 503 DB_ROLE_UNSAFE for role "${role}"`
    );
  }

  assert.throws(
    () =>
      assertNonPrivilegedAppRole({
        currentUser: 'app_runtime',
        rolsuper: true,
        rolbypassrls: false,
      }),
    (err: unknown) => err instanceof DbSecurityGuardError && err.status === 503 && err.code === 'DB_ROLE_UNSAFE'
  );

  assert.throws(
    () =>
      assertNonPrivilegedAppRole({
        currentUser: 'app_runtime',
        rolsuper: false,
        rolbypassrls: true,
      }),
    (err: unknown) => err instanceof DbSecurityGuardError && err.status === 503 && err.code === 'DB_ROLE_UNSAFE'
  );
});

test('[PACK-W18-02] assertSafePgIdentifier enforces strict allowlist regex and optional explicit allowlist', () => {
  assert.equal(assertSafePgIdentifier('bookings'), 'bookings');
  assert.equal(assertSafePgIdentifier('payout_batch_items'), 'payout_batch_items');
  assert.equal(
    assertSafePgIdentifier('tenant_id', ['id', 'tenant_id', 'created_at']),
    'tenant_id'
  );

  const injectionPayloads = [
    '',
    'users; DROP TABLE users--',
    'id) OR 1=1--',
    'pg_catalog.pg_roles',
    'UpperCamelCase',
    '1starts_with_digit',
    'col name',
    '"quoted"',
    'a'.repeat(64),
  ];

  for (const bad of injectionPayloads) {
    assert.throws(
      () => assertSafePgIdentifier(bad),
      (err: unknown) =>
        err instanceof DbSecurityGuardError &&
        err.status === 400 &&
        err.code === 'INVALID_PG_IDENTIFIER',
      `Expected INVALID_PG_IDENTIFIER for "${bad}"`
    );
  }

  assert.throws(
    () => assertSafePgIdentifier('secret_col', ['id', 'created_at']),
    (err: unknown) => err instanceof DbSecurityGuardError && err.code === 'INVALID_PG_IDENTIFIER'
  );
});

test('[PACK-W18-03] buildKeysetCursor & parseKeysetCursor round-trip cleanly and reject malformed/oversized cursors with 400 INVALID_CURSOR', () => {
  const createdAtIso = '2026-06-15T12:30:00.123Z';
  const id = '11111111-2222-4333-8444-555555555555';
  const cursor = buildKeysetCursor({ createdAtIso, id });

  assert.ok(cursor.length > 0 && cursor.length <= 256);
  assert.match(cursor, /^[A-Za-z0-9_-]+$/);

  const parsed = parseKeysetCursor(cursor);
  assert.deepEqual(parsed, { createdAtIso, id });

  const malformedCursors = [
    '',
    'not-valid-base64!',
    'a'.repeat(257),
    Buffer.from(JSON.stringify({ offset: 50 }), 'utf8').toString('base64url'),
    Buffer.from(JSON.stringify({ createdAtIso: 'bad-date', id }), 'utf8').toString('base64url'),
    Buffer.from(JSON.stringify({ createdAtIso, id: 'not-a-uuid' }), 'utf8').toString('base64url'),
    Buffer.from(
      JSON.stringify({ createdAtIso, id, extraField: 'tamper' }),
      'utf8'
    ).toString('base64url'),
  ];

  for (const badCursor of malformedCursors) {
    assert.throws(
      () => parseKeysetCursor(badCursor),
      (err: unknown) =>
        err instanceof DbSecurityGuardError &&
        err.status === 400 &&
        err.code === 'INVALID_CURSOR',
      `Expected 400 INVALID_CURSOR for cursor "${badCursor}"`
    );
  }
});

test('[PACK-W18-04] computeExportSnapshotSha256 & verifySnapshotDigest detect canonical equality and tamper (409 DIGEST_MISMATCH)', () => {
  const digestA = computeExportSnapshotSha256({
    tenantId: 't-1',
    totalsPaise: { net: 150000n, workerFee: 0n },
    rows: [
      { id: 'r2', b: 2, a: 1 },
      { id: 'r1', b: 4, a: 3 },
    ],
  });
  // Reordered object keys must produce the identical canonical SHA-256 digest
  const digestB = computeExportSnapshotSha256({
    rows: [
      { a: 1, b: 2, id: 'r2' },
      { a: 3, b: 4, id: 'r1' },
    ],
    totalsPaise: { workerFee: 0n, net: 150000n },
    tenantId: 't-1',
  });

  assert.match(digestA, /^[0-9a-f]{64}$/);
  assert.equal(digestA, digestB);
  assert.equal(verifySnapshotDigest(digestA, digestB), true);
  assert.doesNotThrow(() => assertSnapshotDigest(digestA, digestB));

  // Single-nibble tamper returns false & throws 409 DIGEST_MISMATCH via assertSnapshotDigest
  const tampered = `${digestA[0] === '0' ? '1' : '0'}${digestA.slice(1)}`;
  assert.equal(verifySnapshotDigest(digestA, tampered), false);
  assert.equal(verifySnapshotDigest(digestA, 'not-a-sha256'), false);
  assert.equal(SNAPSHOT_DIGEST_MISMATCH_STATUS, 409);
  assert.equal(SNAPSHOT_DIGEST_MISMATCH_CODE, 'DIGEST_MISMATCH');

  assert.throws(
    () => assertSnapshotDigest(digestA, tampered),
    (err: unknown) =>
      err instanceof DbSecurityGuardError &&
      err.status === 409 &&
      err.code === 'DIGEST_MISMATCH'
  );

  // Hygiene gate
  const srcPath = path.join(WORKSPACE_ROOT, 'server', 'v4DbSecurityGuards.ts');
  const src = readFileSync(srcPath, 'utf8');
  assert.equal(/\bSYSTEM\b/.test(src), false);
  assert.equal(/vizag\s+pilot/i.test(src), false);
});
