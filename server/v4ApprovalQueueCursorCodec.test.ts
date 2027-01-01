import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CursorCodecError,
  clampApprovalQueueLimit,
  computeQueueFilterDigest,
  decodeApprovalQueueCursor,
  encodeApprovalQueueCursor,
} from './v4ApprovalQueueCursorCodec';

const TEST_HMAC_SECRET = 'runtime-ephemeral-hmac-key-0123456789';
const OTHER_HMAC_SECRET = 'different-ephemeral-hmac-key-9876543210';

test('1. Encode and decode roundtrip succeeds for valid approval queue cursor', () => {
  const filterDigest = computeQueueFilterDigest({
    role: 'ADMIN',
    status: 'PENDING',
    tenantRef: 'tn_vizag_01',
  });

  const token = encodeApprovalQueueCursor({
    createdAtUtcIso: '2027-05-01T08:15:30.250Z',
    id: 'apr_98a12b34',
    sortDir: 'desc',
    filterDigest,
    hmacSecret: TEST_HMAC_SECRET,
  });

  const decoded = decodeApprovalQueueCursor({
    cursor: token,
    hmacSecret: TEST_HMAC_SECRET,
    expectedSortDir: 'desc',
    expectedFilterDigest: filterDigest,
  });

  assert.deepEqual(decoded, {
    createdAtUtcIso: '2027-05-01T08:15:30.250Z',
    id: 'apr_98a12b34',
    sortDir: 'desc',
    filterDigest,
  });
});

test('2. Tampered payload or truncated MAC tag fails closed with INVALID_CURSOR_MAC', () => {
  const filterDigest = computeQueueFilterDigest({ status: 'PENDING' });
  const token = encodeApprovalQueueCursor({
    createdAtUtcIso: '2027-05-01T08:15:30.000Z',
    id: 'apr_item_01',
    sortDir: 'desc',
    filterDigest,
    hmacSecret: TEST_HMAC_SECRET,
  });

  const [payloadB64, tagB64] = token.split('.');
  const flippedPayload =
    (payloadB64[0] === 'A' ? 'B' : 'A') + payloadB64.slice(1);

  assert.throws(
    () =>
      decodeApprovalQueueCursor({
        cursor: `${flippedPayload}.${tagB64}`,
        hmacSecret: TEST_HMAC_SECRET,
        expectedSortDir: 'desc',
        expectedFilterDigest: filterDigest,
      }),
    (err) =>
      err instanceof CursorCodecError && err.code === 'INVALID_CURSOR_MAC'
  );

  // Truncated MAC tag
  assert.throws(
    () =>
      decodeApprovalQueueCursor({
        cursor: `${payloadB64}.${tagB64.slice(0, 10)}`,
        hmacSecret: TEST_HMAC_SECRET,
        expectedSortDir: 'desc',
        expectedFilterDigest: filterDigest,
      }),
    (err) =>
      err instanceof CursorCodecError && err.code === 'INVALID_CURSOR_MAC'
  );
});

test('3. Cross-query replay with different filterDigest fails closed with CURSOR_FILTER_MISMATCH', () => {
  const pendingFilter = computeQueueFilterDigest({ status: 'PENDING' });
  const approvedFilter = computeQueueFilterDigest({ status: 'APPROVED' });

  const token = encodeApprovalQueueCursor({
    createdAtUtcIso: '2027-05-01T08:15:30.000Z',
    id: 'apr_item_02',
    sortDir: 'desc',
    filterDigest: pendingFilter,
    hmacSecret: TEST_HMAC_SECRET,
  });

  assert.throws(
    () =>
      decodeApprovalQueueCursor({
        cursor: token,
        hmacSecret: TEST_HMAC_SECRET,
        expectedSortDir: 'desc',
        expectedFilterDigest: approvedFilter,
      }),
    (err) =>
      err instanceof CursorCodecError && err.code === 'CURSOR_FILTER_MISMATCH'
  );
});

test('4. Mismatched sortDir fails closed with CURSOR_SORT_MISMATCH', () => {
  const filterDigest = computeQueueFilterDigest({ status: 'PENDING' });
  const token = encodeApprovalQueueCursor({
    createdAtUtcIso: '2027-05-01T08:15:30.000Z',
    id: 'apr_item_03',
    sortDir: 'desc',
    filterDigest,
    hmacSecret: TEST_HMAC_SECRET,
  });

  assert.throws(
    () =>
      decodeApprovalQueueCursor({
        cursor: token,
        hmacSecret: TEST_HMAC_SECRET,
        expectedSortDir: 'asc',
        expectedFilterDigest: filterDigest,
      }),
    (err) =>
      err instanceof CursorCodecError && err.code === 'CURSOR_SORT_MISMATCH'
  );
});

test('5. Wrong HMAC secret rejects decode fail-closed with INVALID_CURSOR_MAC', () => {
  const filterDigest = computeQueueFilterDigest({ status: 'PENDING' });
  const token = encodeApprovalQueueCursor({
    createdAtUtcIso: '2027-05-01T08:15:30.000Z',
    id: 'apr_item_04',
    sortDir: 'asc',
    filterDigest,
    hmacSecret: TEST_HMAC_SECRET,
  });

  assert.throws(
    () =>
      decodeApprovalQueueCursor({
        cursor: token,
        hmacSecret: OTHER_HMAC_SECRET,
        expectedSortDir: 'asc',
        expectedFilterDigest: filterDigest,
      }),
    (err) =>
      err instanceof CursorCodecError && err.code === 'INVALID_CURSOR_MAC'
  );
});

test('6. Limit validation clamps integers strictly to 1..100 and rejects non-integers', () => {
  assert.equal(clampApprovalQueueLimit(undefined), 25);
  assert.equal(clampApprovalQueueLimit(0), 1);
  assert.equal(clampApprovalQueueLimit(-10), 1);
  assert.equal(clampApprovalQueueLimit(1), 1);
  assert.equal(clampApprovalQueueLimit(50), 50);
  assert.equal(clampApprovalQueueLimit('100'), 100);
  assert.equal(clampApprovalQueueLimit(500), 100);
  assert.equal(clampApprovalQueueLimit('999'), 100);

  assert.throws(
    () => clampApprovalQueueLimit('abc'),
    (err) =>
      err instanceof CursorCodecError && err.code === 'INVALID_PAGE_LIMIT'
  );
  assert.throws(
    () => clampApprovalQueueLimit(12.5),
    (err) =>
      err instanceof CursorCodecError && err.code === 'INVALID_PAGE_LIMIT'
  );
});

test('7. Malformed, missing-dot, or non-base64url cursor strings fail closed with MALFORMED_CURSOR', () => {
  const filterDigest = computeQueueFilterDigest({ status: 'PENDING' });

  for (const bad of [
    '',
    'singleSegmentOnly',
    'not+valid/base64=.tag==',
    'abc.def.ghi',
    '   ',
  ]) {
    assert.throws(
      () =>
        decodeApprovalQueueCursor({
          cursor: bad,
          hmacSecret: TEST_HMAC_SECRET,
          expectedSortDir: 'desc',
          expectedFilterDigest: filterDigest,
        }),
      (err) =>
        err instanceof CursorCodecError && err.code === 'MALFORMED_CURSOR'
    );
  }
});

test('8. Impossible calendar ISO timestamp fails closed with INVALID_TIMESTAMP', () => {
  const filterDigest = computeQueueFilterDigest({ status: 'PENDING' });

  assert.throws(
    () =>
      encodeApprovalQueueCursor({
        createdAtUtcIso: '2027-02-29T08:15:30.000Z',
        id: 'apr_item_08',
        sortDir: 'desc',
        filterDigest,
        hmacSecret: TEST_HMAC_SECRET,
      }),
    (err) =>
      err instanceof CursorCodecError && err.code === 'INVALID_TIMESTAMP'
  );

  assert.throws(
    () =>
      encodeApprovalQueueCursor({
        createdAtUtcIso: '2027-05-01T08:15:30+05:30',
        id: 'apr_item_08',
        sortDir: 'desc',
        filterDigest,
        hmacSecret: TEST_HMAC_SECRET,
      }),
    (err) =>
      err instanceof CursorCodecError && err.code === 'INVALID_TIMESTAMP'
  );
});

test('9. Pipe delimiter or ASCII control chars in cursor ID fail closed with INVALID_IDENTIFIER', () => {
  const filterDigest = computeQueueFilterDigest({ status: 'PENDING' });

  assert.throws(
    () =>
      encodeApprovalQueueCursor({
        createdAtUtcIso: '2027-05-01T08:15:30.000Z',
        id: 'apr|injected',
        sortDir: 'desc',
        filterDigest,
        hmacSecret: TEST_HMAC_SECRET,
      }),
    (err) =>
      err instanceof CursorCodecError && err.code === 'INVALID_IDENTIFIER'
  );

  assert.throws(
    () =>
      encodeApprovalQueueCursor({
        createdAtUtcIso: '2027-05-01T08:15:30.000Z',
        id: 'apr_\u0007ctrl',
        sortDir: 'desc',
        filterDigest,
        hmacSecret: TEST_HMAC_SECRET,
      }),
    (err) =>
      err instanceof CursorCodecError && err.code === 'INVALID_IDENTIFIER'
  );
});

test('10. Encoding and filterDigest computation are byte-for-byte deterministic', () => {
  const d1 = computeQueueFilterDigest({ status: 'PENDING', role: 'BUYER' });
  const d2 = computeQueueFilterDigest({ role: 'BUYER', status: 'PENDING' });
  assert.equal(d1, d2);

  const c1 = encodeApprovalQueueCursor({
    createdAtUtcIso: '2027-05-01T08:15:30.000Z',
    id: 'apr_det_01',
    sortDir: 'desc',
    filterDigest: d1,
    hmacSecret: TEST_HMAC_SECRET,
  });
  const c2 = encodeApprovalQueueCursor({
    createdAtUtcIso: '2027-05-01T08:15:30.000Z',
    id: 'apr_det_01',
    sortDir: 'desc',
    filterDigest: d2,
    hmacSecret: TEST_HMAC_SECRET,
  });

  assert.equal(c1, c2);
});

test('R-01. Rejects HMAC secret with fewer than 4 distinct characters (entropy minimum)', () => {
  const weakSecret = 'aaaaaaaaaaaaaaaa';
  assert.throws(
    () =>
      encodeApprovalQueueCursor({
        createdAtUtcIso: '2027-01-01T10:00:00Z',
        id: 'APPROVAL-001',
        sortDir: 'asc',
        filterDigest: 'abcdef0123456789abcdef0123456789',
        hmacSecret: weakSecret,
      }),
    (err: unknown) => {
      assert.ok(err instanceof CursorCodecError);
      assert.equal((err as CursorCodecError).code, 'INVALID_HMAC_SECRET');
      return true;
    },
  );
});

test('R-02. Rejects HMAC secret composed of single character class (all digits)', () => {
  const digitSecret = '1234567890123456';
  assert.throws(
    () =>
      encodeApprovalQueueCursor({
        createdAtUtcIso: '2027-01-01T10:00:00Z',
        id: 'APPROVAL-002',
        sortDir: 'asc',
        filterDigest: 'abcdef0123456789abcdef0123456789',
        hmacSecret: digitSecret,
      }),
    (err: unknown) => {
      assert.ok(err instanceof CursorCodecError);
      assert.equal((err as CursorCodecError).code, 'INVALID_HMAC_SECRET');
      return true;
    },
  );
});

test('R-03. Rejects HMAC secret composed of single character class (all lowercase)', () => {
  const lowerSecret = 'abcdefghijklmnop';
  assert.throws(
    () =>
      encodeApprovalQueueCursor({
        createdAtUtcIso: '2027-01-01T10:00:00Z',
        id: 'APPROVAL-003',
        sortDir: 'asc',
        filterDigest: 'abcdef0123456789abcdef0123456789',
        hmacSecret: lowerSecret,
      }),
    (err: unknown) => {
      assert.ok(err instanceof CursorCodecError);
      assert.equal((err as CursorCodecError).code, 'INVALID_HMAC_SECRET');
      return true;
    },
  );
});

test('R-04. {status:null} and {} produce DIFFERENT filter digests (no cross-filter replay)', () => {
  const digestA = computeQueueFilterDigest({ status: 'APPROVED' });
  const digestB = computeQueueFilterDigest({ status: null });
  const digestC = computeQueueFilterDigest({});
  assert.notEqual(digestA, digestB);
  assert.notEqual(digestB, digestC);
  assert.notEqual(digestA, digestC);
});

test('R-05. {status:undefined} and {} produce DIFFERENT filter digests', () => {
  const digestWithUndef = computeQueueFilterDigest({ status: undefined as unknown as string });
  const digestEmpty = computeQueueFilterDigest({});
  assert.notEqual(digestWithUndef, digestEmpty);
});

test('R-06. Cursor encoded with {status:null} fails decode with {status:APPROVED} filter', () => {
  const cursor = encodeApprovalQueueCursor({
    createdAtUtcIso: '2027-01-01T10:00:00Z',
    id: 'APPROVAL-006',
    sortDir: 'asc',
    filterDigest: computeQueueFilterDigest({ status: null }),
    hmacSecret: TEST_HMAC_SECRET,
  });
  assert.throws(
    () =>
      decodeApprovalQueueCursor({
        cursor,
        hmacSecret: TEST_HMAC_SECRET,
        expectedSortDir: 'asc',
        expectedFilterDigest: computeQueueFilterDigest({ status: 'APPROVED' }),
      }),
    (err: unknown) => {
      assert.ok(err instanceof CursorCodecError);
      assert.equal((err as CursorCodecError).code, 'CURSOR_FILTER_MISMATCH');
      return true;
    },
  );
});

test('R-07. Accepts HMAC secret with adequate entropy (mixed char classes)', () => {
  const goodSecret = 'X9k2mP7qR4sT8vW3';
  const cursor = encodeApprovalQueueCursor({
    createdAtUtcIso: '2027-01-01T10:00:00Z',
    id: 'APPROVAL-007',
    sortDir: 'asc',
    filterDigest: 'abcdef0123456789abcdef0123456789',
    hmacSecret: goodSecret,
  });
  assert.ok(cursor.length > 0);
});
