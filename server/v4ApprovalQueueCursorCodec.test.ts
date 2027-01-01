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
