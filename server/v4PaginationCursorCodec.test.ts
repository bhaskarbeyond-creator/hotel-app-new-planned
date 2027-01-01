/**
 * AtithiOps V4 — Unit Tests for `server/v4PaginationCursorCodec.ts`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  clampPageLimit,
  decodeSignedPaginationCursor,
  encodeSignedPaginationCursor,
  MAX_SIGNED_CURSOR_BYTES,
} from './v4PaginationCursorCodec';

const SIGNING_KEY = 'atithiops-v4-test-cursor-hmac-secret-key-32b';
const ALT_SIGNING_KEY = 'different-signing-key-should-fail-verify-999';

const SAMPLE_CONTEXT = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  surface: 'ADMIN_AUDIT_LOG',
  sortKey: 'created_at_desc',
} as const;

test('[CURSOR-01] Pure zero-external-dependency TypeScript with node:crypto only and zero Number() on paise', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'server/v4PaginationCursorCodec.ts'), 'utf8');
  const imports = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.deepEqual(imports, ['node:crypto']);
  assert.equal(/Number\([^)]*paise/i.test(src), false);
});

test('[CURSOR-02] Round-trip encode/decode preserves exact keyset fields with timing-safe HMAC verification', () => {
  const nowMs = 1_767_000_000_000;
  const token = encodeSignedPaginationCursor(
    {
      createdAtIso: '2026-12-31T10:15:30.123Z',
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      tenantId: '11111111-1111-4111-8111-111111111111',
      surface: 'ADMIN_AUDIT_LOG',
      sortKey: 'created_at_desc',
    },
    SIGNING_KEY,
    { nowMs, ttlMs: 60_000 }
  );

  assert.ok(token.includes('.'));
  assert.ok(Buffer.byteLength(token, 'utf8') <= MAX_SIGNED_CURSOR_BYTES);

  const decoded = decodeSignedPaginationCursor(
    token,
    {
      tenantId: '11111111-1111-4111-8111-111111111111',
      surface: 'ADMIN_AUDIT_LOG',
      sortKey: 'created_at_desc',
    },
    SIGNING_KEY,
    { nowMs: nowMs + 30_000 }
  );

  assert.equal(decoded.ok, true);
  if (decoded.ok) {
    assert.equal(decoded.cursor.createdAtIso, '2026-12-31T10:15:30.123Z');
    assert.equal(decoded.cursor.id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    assert.equal(decoded.cursor.tenantId, SAMPLE_CONTEXT.tenantId);
    assert.equal(decoded.cursor.surface, 'ADMIN_AUDIT_LOG');
    assert.equal(decoded.cursor.sortKey, 'created_at_desc');
    assert.equal(decoded.cursor.expiresAtMs, nowMs + 60_000);
  }
});

test('[CURSOR-03] Hard rejects cross-tenant, cross-surface, and cross-sortKey cursor replay with 400 INVALID_CURSOR', () => {
  const nowMs = 1_767_000_000_000;
  const token = encodeSignedPaginationCursor(
    {
      createdAtIso: '2026-12-31T10:15:30.000Z',
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      ...SAMPLE_CONTEXT,
    },
    SIGNING_KEY,
    { nowMs }
  );

  const crossTenant = decodeSignedPaginationCursor(
    token,
    {
      ...SAMPLE_CONTEXT,
      tenantId: '22222222-2222-4222-8222-222222222222',
    },
    SIGNING_KEY,
    { nowMs }
  );
  assert.equal(crossTenant.ok, false);
  if (!crossTenant.ok) {
    assert.equal(crossTenant.httpStatus, 400);
    assert.equal(crossTenant.code, 'INVALID_CURSOR');
  }

  const crossSurface = decodeSignedPaginationCursor(
    token,
    {
      ...SAMPLE_CONTEXT,
      surface: 'WORKER_SHIFTS',
    },
    SIGNING_KEY,
    { nowMs }
  );
  assert.equal(crossSurface.ok, false);
  if (!crossSurface.ok) {
    assert.equal(crossSurface.httpStatus, 400);
    assert.equal(crossSurface.code, 'INVALID_CURSOR');
  }

  const crossSortKey = decodeSignedPaginationCursor(
    token,
    {
      ...SAMPLE_CONTEXT,
      sortKey: 'amount_asc',
    },
    SIGNING_KEY,
    { nowMs }
  );
  assert.equal(crossSortKey.ok, false);
  if (!crossSortKey.ok) {
    assert.equal(crossSortKey.httpStatus, 400);
    assert.equal(crossSortKey.code, 'INVALID_CURSOR');
  }
});

test('[CURSOR-04] Rejects tampered payload, tampered signature, wrong secret, and unsigned cursors with 400 INVALID_CURSOR', () => {
  const nowMs = 1_767_000_000_000;
  const token = encodeSignedPaginationCursor(
    {
      createdAtIso: '2026-12-31T10:15:30.000Z',
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      ...SAMPLE_CONTEXT,
    },
    SIGNING_KEY,
    { nowMs }
  );

  const [payloadB64u, sigB64u] = token.split('.');
  const flippedChar = sigB64u[0] === 'A' ? 'B' : 'A';
  const tamperedSig = `${payloadB64u}.${flippedChar}${sigB64u.slice(1)}`;

  const sigRes = decodeSignedPaginationCursor(tamperedSig, SAMPLE_CONTEXT, SIGNING_KEY, { nowMs });
  assert.equal(sigRes.ok, false);
  if (!sigRes.ok) {
    assert.equal(sigRes.httpStatus, 400);
    assert.equal(sigRes.code, 'INVALID_CURSOR');
  }

  // Forge modified payload keeping original sig
  const forgedPayload = Buffer.from(
    JSON.stringify({
      v: 1,
      createdAtIso: '2026-12-31T10:15:30.000Z',
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      ...SAMPLE_CONTEXT,
      exp: nowMs + 60_000,
    }),
    'utf8'
  ).toString('base64url');
  const forgedToken = `${forgedPayload}.${sigB64u}`;
  const forgedRes = decodeSignedPaginationCursor(forgedToken, SAMPLE_CONTEXT, SIGNING_KEY, { nowMs });
  assert.equal(forgedRes.ok, false);
  if (!forgedRes.ok) {
    assert.equal(forgedRes.code, 'INVALID_CURSOR');
  }

  const wrongSecretRes = decodeSignedPaginationCursor(token, SAMPLE_CONTEXT, ALT_SIGNING_KEY, { nowMs });
  assert.equal(wrongSecretRes.ok, false);

  const unsignedRes = decodeSignedPaginationCursor(payloadB64u, SAMPLE_CONTEXT, SIGNING_KEY, { nowMs });
  assert.equal(unsignedRes.ok, false);
  if (!unsignedRes.ok) {
    assert.equal(unsignedRes.code, 'INVALID_CURSOR');
  }
});

test('[CURSOR-05] Rejects expired cursors deterministically once clock advances past exp', () => {
  const nowMs = 1_767_000_000_000;
  const token = encodeSignedPaginationCursor(
    {
      createdAtIso: '2026-12-31T10:15:30.000Z',
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      ...SAMPLE_CONTEXT,
    },
    SIGNING_KEY,
    { nowMs, ttlMs: 10_000 }
  );

  // At exact boundary -> still valid
  const atBoundary = decodeSignedPaginationCursor(token, SAMPLE_CONTEXT, SIGNING_KEY, {
    nowMs: nowMs + 10_000,
  });
  assert.equal(atBoundary.ok, true);

  // 1ms past expiry -> 400 INVALID_CURSOR
  const expired = decodeSignedPaginationCursor(token, SAMPLE_CONTEXT, SIGNING_KEY, {
    nowMs: nowMs + 10_001,
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) {
    assert.equal(expired.httpStatus, 400);
    assert.equal(expired.code, 'INVALID_CURSOR');
  }
});

test('[CURSOR-06] Rejects oversized (>1024 B), malformed, and prototype-polluting signed payloads with 400 INVALID_CURSOR', () => {
  const oversized = `${'A'.repeat(1025)}.${'B'.repeat(43)}`;
  const oversizedRes = decodeSignedPaginationCursor(oversized, SAMPLE_CONTEXT, SIGNING_KEY);
  assert.equal(oversizedRes.ok, false);
  if (!oversizedRes.ok) {
    assert.equal(oversizedRes.httpStatus, 400);
    assert.equal(oversizedRes.code, 'INVALID_CURSOR');
  }

  // Non-base64url chars
  const badChars = decodeSignedPaginationCursor('abc$def.ghi$jkl', SAMPLE_CONTEXT, SIGNING_KEY);
  assert.equal(badChars.ok, false);
  if (!badChars.ok) {
    assert.equal(badChars.code, 'INVALID_CURSOR');
  }

  // Empty string
  const emptyRes = decodeSignedPaginationCursor('', SAMPLE_CONTEXT, SIGNING_KEY);
  assert.equal(emptyRes.ok, false);
  if (!emptyRes.ok) {
    assert.equal(emptyRes.code, 'INVALID_CURSOR');
  }

  // Signed payload containing forbidden __proto__ key
  const protoJson = JSON.stringify({
    v: 1,
    createdAtIso: '2026-12-31T10:15:30.000Z',
    id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    ...SAMPLE_CONTEXT,
    exp: Date.now() + 60_000,
  }).replace('{', '{"__proto__":{"polluted":true},');
  const protoB64u = Buffer.from(protoJson, 'utf8').toString('base64url');
  const protoSig = createHmac('sha256', SIGNING_KEY).update(protoB64u, 'utf8').digest('base64url');
  const protoRes = decodeSignedPaginationCursor(`${protoB64u}.${protoSig}`, SAMPLE_CONTEXT, SIGNING_KEY);
  assert.equal(protoRes.ok, false);
  if (!protoRes.ok) {
    assert.equal(protoRes.httpStatus, 400);
    assert.equal(protoRes.code, 'INVALID_CURSOR');
  }
});

test('[CURSOR-07] clampPageLimit clamps positive integers to [1..maxLimit], defaults when omitted, and fails closed on NaN/float/negative/zero', () => {
  const opts = { defaultLimit: 25, maxLimit: 100 };

  assert.deepEqual(clampPageLimit(undefined, opts), { ok: true, limit: 25 });
  assert.deepEqual(clampPageLimit(null, opts), { ok: true, limit: 25 });
  assert.deepEqual(clampPageLimit('   ', opts), { ok: true, limit: 25 });
  assert.deepEqual(clampPageLimit(1, opts), { ok: true, limit: 1 });
  assert.deepEqual(clampPageLimit('50', opts), { ok: true, limit: 50 });
  assert.deepEqual(clampPageLimit(500, opts), { ok: true, limit: 100 });
  assert.deepEqual(clampPageLimit('999', opts), { ok: true, limit: 100 });

  for (const invalid of [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    0,
    '0',
    -1,
    '-10',
    12.5,
    '12.5',
    '1e2',
    '25abc',
    'abc',
    true,
    {},
    [],
  ]) {
    const res = clampPageLimit(invalid, opts);
    assert.equal(res.ok, false, `Expected failure for invalid limit: ${String(invalid)}`);
    if (!res.ok) {
      assert.equal(res.httpStatus, 400);
      assert.equal(res.code, 'INVALID_LIMIT');
    }
  }
});

test('[CURSOR-08] Weak or missing HMAC secret fails closed on both encode and decode', () => {
  assert.throws(
    () =>
      encodeSignedPaginationCursor(
        {
          createdAtIso: '2026-12-31T10:15:30.000Z',
          id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
          ...SAMPLE_CONTEXT,
        },
        'too-short'
      ),
    /at least 16 bytes/
  );

  const token = encodeSignedPaginationCursor(
    {
      createdAtIso: '2026-12-31T10:15:30.000Z',
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      ...SAMPLE_CONTEXT,
    },
    SIGNING_KEY
  );
  const weakDecode = decodeSignedPaginationCursor(token, SAMPLE_CONTEXT, '');
  assert.equal(weakDecode.ok, false);
  if (!weakDecode.ok) {
    assert.equal(weakDecode.httpStatus, 400);
    assert.equal(weakDecode.code, 'INVALID_CURSOR');
  }
});
