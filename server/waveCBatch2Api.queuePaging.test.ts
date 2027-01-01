import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Batch2Error,
  decodeQueueCursor,
  encodeQueueCursor,
  queueRead,
} from './waveCBatch2Api.ts';

const ACTOR = '11111111-1111-4111-8111-111111111111';
const PROPOSAL_ID = '22222222-2222-4222-8222-222222222222';
const DEST = 'admin.approvals.waivers';

type Call = { sql: string; params: unknown[] };

function fakeDb(rows: Record<string, unknown>[]) {
  const calls: Call[] = [];
  const db = {
    async query(sql: string, params: unknown[]) {
      calls.push({ sql, params });
      return { rows };
    },
  };
  return { db: db as never, calls };
}

function row(n: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return {
    id,
    version: 1,
    makerIsCurrentUser: false,
    description: `item ${n}`,
    status: 'PENDING',
    disputeRef: null,
    reason: null,
    priorValue: null,
    requestedValue: null,
    amount_paise: null,
    _cat: `2027-01-01 10:00:0${n}.123456+00`,
    proposedAt: null,
    decidedAt: null,
    intentDigest: null,
    mfaIssuedAt: null,
    mfaExpiresAt: null,
    mfaConsumedAt: null,
    ...extra,
  };
}

test('R1 legacy call (no limit/cursor) keeps the bare-array shape and the 100-row cap', async () => {
  const { db, calls } = fakeDb([row(1), row(2)]);
  const out = await queueRead(db, DEST, ACTOR);
  assert.ok(Array.isArray(out), 'legacy mode must return an array');
  assert.equal(out.length, 2);
  assert.match(calls[0].sql, /LIMIT 100$/);
  assert.ok(!calls[0].sql.includes('<($3::timestamptz'), 'legacy mode must not add a cursor clause');
  for (const r of out as Record<string, unknown>[]) {
    assert.equal('_cat' in r, false, 'internal sort column must not leak');
  }
});

test('R2 paged call returns items, hasMore and a cursor that resumes after the last item', async () => {
  const { db, calls } = fakeDb([row(3), row(2), row(1)]);
  const out = (await queueRead(db, DEST, ACTOR, { limit: '2' })) as {
    items: Record<string, unknown>[];
    hasMore: boolean;
    nextCursor: string | null;
  };
  assert.equal(out.items.length, 2);
  assert.equal(out.hasMore, true);
  assert.ok(out.nextCursor);
  assert.deepEqual(decodeQueueCursor(out.nextCursor), {
    t: '2027-01-01 10:00:02.123456+00',
    i: row(2).id as string,
  });
  assert.equal(calls[0].params[2], 3, 'limit+1 row is fetched to detect hasMore');
});

test('R3 last page reports hasMore=false and a null cursor', async () => {
  const { db } = fakeDb([row(2)]);
  const out = (await queueRead(db, DEST, ACTOR, { limit: '5' })) as {
    hasMore: boolean;
    nextCursor: string | null;
  };
  assert.equal(out.hasMore, false);
  assert.equal(out.nextCursor, null);
});

test('R4 cursor is forwarded to a keyset predicate with exact timestamp and uuid parameters', async () => {
  const cursor = encodeQueueCursor('2027-01-01 10:00:02.123456+00', PROPOSAL_ID);
  const { db, calls } = fakeDb([]);
  await queueRead(db, DEST, ACTOR, { cursor, limit: '10' });
  assert.match(calls[0].sql, /\(p\.created_at,p\.id\)<\(\$3::timestamptz,\$4::uuid\)/);
  assert.equal(calls[0].params[2], '2027-01-01 10:00:02.123456+00');
  assert.equal(calls[0].params[3], PROPOSAL_ID);
  assert.match(calls[0].sql, /ORDER BY p\.created_at DESC,p\.id DESC/);
});

test('R5 invalid limit values are rejected with INVALID_LIMIT', async () => {
  for (const bad of ['0', '101', 'abc', '1.5', '-3', '', '025']) {
    const { db } = fakeDb([]);
    await assert.rejects(
      () => queueRead(db, DEST, ACTOR, { limit: bad }),
      (e: unknown) => e instanceof Batch2Error && e.status === 422 && e.code === 'INVALID_LIMIT',
      `limit ${JSON.stringify(bad)} must be rejected`
    );
  }
});

test('R6 malformed cursors are rejected with INVALID_CURSOR, never forwarded to SQL', async () => {
  const badCursors = [
    'not-base64-json!!',
    Buffer.from('["x"]').toString('base64url'),
    encodeQueueCursor('2027-02-31 10:00:00+00', PROPOSAL_ID),
    encodeQueueCursor('2027-01-01 10:00:00+00', 'not-a-uuid'),
    Buffer.from(JSON.stringify({ t: '2027-01-01 10:00:00+00', i: PROPOSAL_ID, x: 1 })).toString('base64url'),
  ];
  for (const cursor of badCursors) {
    const { db, calls } = fakeDb([]);
    await assert.rejects(
      () => queueRead(db, DEST, ACTOR, { cursor }),
      (e: unknown) => e instanceof Batch2Error && e.status === 422 && e.code === 'INVALID_CURSOR',
    );
    assert.equal(calls.length, 0, 'no query may run with an invalid cursor');
  }
});

test('R7 decision SHA-256, audit timestamps and MFA fields come from the backend row, joined on the grant token digest', async () => {
  const digest = 'a'.repeat(64);
  const decided = row(1, {
    status: 'APPROVED',
    intentDigest: digest,
    decidedAt: '2027-01-01T10:05:00.000Z',
    mfaIssuedAt: '2027-01-01T10:01:00.000Z',
    mfaExpiresAt: '2027-01-01T10:06:00.000Z',
    mfaConsumedAt: '2027-01-01T10:02:00.000Z',
  });
  const pending = row(2);
  const { db, calls } = fakeDb([decided, pending]);
  const out = (await queueRead(db, DEST, ACTOR)) as Record<string, unknown>[];
  assert.equal(out[0].intentDigest, digest);
  assert.equal(out[0].mfaExpiresAt, '2027-01-01T10:06:00.000Z');
  assert.equal(out[1].mfaExpiresAt, null, 'pending rows must not invent MFA values');
  assert.match(calls[0].sql, /LEFT JOIN .*admin_step_up_grants g ON \(g\.tenant_id,g\.token_digest\)=\(d\.tenant_id,d\.grant_hash\)/);
  const selectList = calls[0].sql.slice(0, calls[0].sql.indexOf(' FROM '));
  assert.ok(!/token_digest|grant_hash/.test(selectList), 'token digest and grant hash must never be selected');
});
