import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeQueueCursor, encodeQueueCursor } from './waveCBatch2Api';

// Turn 9 audit R-tests: keyset cursor for the approval queue. The cursor is the only
// user-controlled value that reaches the (created_at, id) keyset predicate, so it must
// round-trip exactly and reject everything else before SQL.

const ID = '11111111-1111-4111-8111-111111111111';

function code(fn: () => unknown): number | string {
  try {
    fn();
    return 'NO_THROW';
  } catch (err) {
    return (err as { code?: string }).code ?? 'UNKNOWN';
  }
}

test('[V4-WCB2-R1] Cursor round-trips microsecond UTC and offset timestamps exactly', () => {
  assert.deepEqual(decodeQueueCursor(encodeQueueCursor('2027-01-01 10:00:00.123456+00', ID)), {
    t: '2027-01-01 10:00:00.123456+00',
    i: ID,
  });
  assert.deepEqual(decodeQueueCursor(encodeQueueCursor('2027-01-01 15:30:00+05:30', ID)), {
    t: '2027-01-01 15:30:00+05:30',
    i: ID,
  });
});

test('[V4-WCB2-R2] Impossible calendar date in cursor is rejected before SQL', () => {
  assert.notEqual(code(() => decodeQueueCursor(encodeQueueCursor('2027-02-31 10:00:00+00', ID))), 'NO_THROW');
});

test('[V4-WCB2-R3] SQL-looking timestamp payload and non-UUID id are rejected', () => {
  assert.notEqual(code(() => decodeQueueCursor(encodeQueueCursor("2027-01-01' OR 1=1--", ID))), 'NO_THROW');
  assert.notEqual(code(() => decodeQueueCursor(encodeQueueCursor('2027-01-01 10:00:00+00', "x' OR '1'='1"))), 'NO_THROW');
});

test('[V4-WCB2-R4] Cursor with extra keys, prototype keys, or non-JSON is rejected', () => {
  const extra = Buffer.from(JSON.stringify({ t: '2027-01-01 10:00:00+00', i: ID, x: 1 })).toString('base64url');
  const proto = Buffer.from(`{"__proto__":{"t":"2027-01-01 10:00:00+00"},"i":"${ID}"}`).toString('base64url');
  assert.notEqual(code(() => decodeQueueCursor(extra)), 'NO_THROW');
  assert.notEqual(code(() => decodeQueueCursor(proto)), 'NO_THROW');
  assert.notEqual(code(() => decodeQueueCursor('not-a-cursor')), 'NO_THROW');
});
