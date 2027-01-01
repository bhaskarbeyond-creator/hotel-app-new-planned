import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InboundEventDeduperError,
  computePayloadSha256,
  createInMemoryInboundEventDeduper,
} from './v4InboundEventDeduper';

const NOW = '2027-03-01T12:00:00.000Z';
const EVENT_TS = '2027-03-01T11:59:10.000Z';

test('1. First-seen webhook event is accepted for processing with FIRST_SEEN and HTTP 200', () => {
  const deduper = createInMemoryInboundEventDeduper({
    maxEntries: 10,
    ttlSeconds: 3600,
    replayWindowSeconds: 300,
  });

  const res = deduper.checkAndRecord({
    provider: 'RAZORPAYX_PAYOUT',
    eventId: 'evt_rzp_001',
    eventTimestampUtcIso: EVENT_TS,
    nowUtcIso: NOW,
    payload: { event: 'payout.processed', utr: 'UTR998877', amountPaise: '450000' },
  });

  assert.equal(res.outcome, 'FIRST_SEEN');
  assert.equal(res.httpStatus, 200);
  assert.equal(res.shouldProcess, true);
  assert.equal(res.securityAlert, false);
  assert.equal(res.activeEntryCount, 1);
  assert.ok(res.record !== null);
  assert.equal(res.record.status, 'ACCEPTED');

  const updated = deduper.markProcessed('RAZORPAYX_PAYOUT', 'evt_rzp_001', 'ADMIN');
  assert.equal(updated?.status, 'PROCESSED');
});

test('2. Duplicate eventId with identical payload hash returns IDEMPOTENT_DUPLICATE 200 no-op', () => {
  const deduper = createInMemoryInboundEventDeduper({
    maxEntries: 10,
    ttlSeconds: 3600,
    replayWindowSeconds: 300,
  });

  const payload = { amountPaise: '125000', event: 'payout.processed', id: 'p_1' };
  const first = deduper.checkAndRecord({
    provider: 'RAZORPAYX_PAYOUT',
    eventId: 'evt_dup_1',
    eventTimestampUtcIso: EVENT_TS,
    nowUtcIso: NOW,
    payload,
  });
  assert.equal(first.outcome, 'FIRST_SEEN');

  const second = deduper.checkAndRecord({
    provider: 'RAZORPAYX_PAYOUT',
    eventId: 'evt_dup_1',
    eventTimestampUtcIso: EVENT_TS,
    nowUtcIso: '2027-03-01T12:00:15.000Z',
    payload: { id: 'p_1', event: 'payout.processed', amountPaise: '125000' },
  });

  assert.equal(second.outcome, 'IDEMPOTENT_DUPLICATE');
  assert.equal(second.httpStatus, 200);
  assert.equal(second.shouldProcess, false);
  assert.equal(second.securityAlert, false);
  assert.equal(second.payloadSha256, first.payloadSha256);
});

test('3. Same eventId with mutated payload triggers PAYLOAD_CONFLICT 409 security alert', () => {
  const deduper = createInMemoryInboundEventDeduper({
    maxEntries: 10,
    ttlSeconds: 3600,
    replayWindowSeconds: 300,
  });

  deduper.checkAndRecord({
    provider: 'RAZORPAYX_PAYOUT',
    eventId: 'evt_tamper_1',
    eventTimestampUtcIso: EVENT_TS,
    nowUtcIso: NOW,
    payload: { amountPaise: '50000' },
  });

  const conflict = deduper.checkAndRecord({
    provider: 'RAZORPAYX_PAYOUT',
    eventId: 'evt_tamper_1',
    eventTimestampUtcIso: EVENT_TS,
    nowUtcIso: '2027-03-01T12:00:30.000Z',
    payload: { amountPaise: '5000000' },
  });

  assert.equal(conflict.outcome, 'PAYLOAD_CONFLICT');
  assert.equal(conflict.httpStatus, 409);
  assert.equal(conflict.shouldProcess, false);
  assert.equal(conflict.securityAlert, true);
});

test('4. Stale timestamp outside replay window returns EXPIRED_REPLAY alert without storing', () => {
  const deduper = createInMemoryInboundEventDeduper({
    maxEntries: 10,
    ttlSeconds: 3600,
    replayWindowSeconds: 300,
  });

  const res = deduper.checkAndRecord({
    provider: 'WHATSAPP_SMS_OTP',
    eventId: 'evt_stale_99',
    eventTimestampUtcIso: '2027-03-01T11:50:00.000Z', // 600s old > 300s window
    nowUtcIso: NOW,
    payload: { status: 'delivered' },
  });

  assert.equal(res.outcome, 'EXPIRED_REPLAY');
  assert.equal(res.httpStatus, 409);
  assert.equal(res.shouldProcess, false);
  assert.equal(res.securityAlert, true);
  assert.equal(res.record, null);
  assert.equal(deduper.size(), 0);
});

test('5. Cross-provider isolation allows identical eventId across distinct providers', () => {
  const deduper = createInMemoryInboundEventDeduper({
    maxEntries: 10,
    ttlSeconds: 3600,
    replayWindowSeconds: 300,
  });

  const r1 = deduper.checkAndRecord({
    provider: 'RAZORPAYX_PAYOUT',
    eventId: 'shared_evt_001',
    eventTimestampUtcIso: EVENT_TS,
    nowUtcIso: NOW,
    payload: { source: 'razorpayx' },
  });
  const r2 = deduper.checkAndRecord({
    provider: 'EKYC_VERIFICATION',
    eventId: 'shared_evt_001',
    eventTimestampUtcIso: EVENT_TS,
    nowUtcIso: NOW,
    payload: { source: 'ekyc' },
  });

  assert.equal(r1.outcome, 'FIRST_SEEN');
  assert.equal(r2.outcome, 'FIRST_SEEN');
  assert.equal(deduper.size(), 2);
});

test('6. Prototype keys (constructor, __proto__, toString) never collide or pollute', () => {
  const deduper = createInMemoryInboundEventDeduper({
    maxEntries: 10,
    ttlSeconds: 3600,
    replayWindowSeconds: 300,
  });

  const a = deduper.checkAndRecord({
    provider: '__proto__',
    eventId: 'constructor',
    eventTimestampUtcIso: EVENT_TS,
    nowUtcIso: NOW,
    payload: { toString: 'safe', constructor: 'ignored' },
  });
  const b = deduper.checkAndRecord({
    provider: 'toString',
    eventId: 'hasOwnProperty',
    eventTimestampUtcIso: EVENT_TS,
    nowUtcIso: NOW,
    payload: { ok: true },
  });

  assert.equal(a.outcome, 'FIRST_SEEN');
  assert.equal(b.outcome, 'FIRST_SEEN');
  assert.equal(deduper.size(), 2);
  assert.equal(deduper.peek('__proto__', 'constructor')?.eventId, 'constructor');
});

test('7. Bounded store evicts expired entries first to admit fresh valid events', () => {
  const deduper = createInMemoryInboundEventDeduper({
    maxEntries: 2,
    ttlSeconds: 600,
    replayWindowSeconds: 300,
  });

  deduper.checkAndRecord({
    provider: 'P1',
    eventId: 'e1',
    eventTimestampUtcIso: '2027-03-01T12:00:00.000Z',
    nowUtcIso: '2027-03-01T12:00:00.000Z',
    payload: { i: 1 },
  });
  deduper.checkAndRecord({
    provider: 'P1',
    eventId: 'e2',
    eventTimestampUtcIso: '2027-03-01T12:00:10.000Z',
    nowUtcIso: '2027-03-01T12:00:10.000Z',
    payload: { i: 2 },
  });

  // 15 minutes later (> 600s TTL), both entries are expired and safely evicted before admitting e3.
  const r3 = deduper.checkAndRecord({
    provider: 'P1',
    eventId: 'e3',
    eventTimestampUtcIso: '2027-03-01T12:15:00.000Z',
    nowUtcIso: '2027-03-01T12:15:00.000Z',
    payload: { i: 3 },
  });

  assert.equal(r3.outcome, 'FIRST_SEEN');
  assert.equal(r3.evictedExpiredCount, 2);
  assert.equal(r3.activeEntryCount, 1);
});

test('8. Store fails closed with CAPACITY_EXCEEDED when full of active unexpired entries', () => {
  const deduper = createInMemoryInboundEventDeduper({
    maxEntries: 2,
    ttlSeconds: 3600,
    replayWindowSeconds: 300,
  });

  deduper.checkAndRecord({
    provider: 'P1',
    eventId: 'e1',
    eventTimestampUtcIso: EVENT_TS,
    nowUtcIso: NOW,
    payload: { i: 1 },
  });
  deduper.checkAndRecord({
    provider: 'P1',
    eventId: 'e2',
    eventTimestampUtcIso: EVENT_TS,
    nowUtcIso: NOW,
    payload: { i: 2 },
  });

  assert.throws(
    () =>
      deduper.checkAndRecord({
        provider: 'P1',
        eventId: 'e3',
        eventTimestampUtcIso: EVENT_TS,
        nowUtcIso: '2027-03-01T12:01:00.000Z',
        payload: { i: 3 },
      }),
    (err) =>
      err instanceof InboundEventDeduperError &&
      err.code === 'CAPACITY_EXCEEDED'
  );
  assert.equal(deduper.size(), 2);
});

test('9. Non-UTC and impossible calendar ISO-8601 timestamps fail closed', () => {
  const deduper = createInMemoryInboundEventDeduper({
    maxEntries: 5,
    ttlSeconds: 3600,
    replayWindowSeconds: 300,
  });

  assert.throws(
    () =>
      deduper.checkAndRecord({
        provider: 'P1',
        eventId: 'e_bad_tz',
        eventTimestampUtcIso: '2027-03-01T12:00:00+05:30',
        nowUtcIso: NOW,
        payload: { ok: true },
      }),
    (err) =>
      err instanceof InboundEventDeduperError && err.code === 'INVALID_TIMESTAMP'
  );

  assert.throws(
    () =>
      deduper.checkAndRecord({
        provider: 'P1',
        eventId: 'e_bad_leap',
        eventTimestampUtcIso: '2027-02-29T12:00:00.000Z',
        nowUtcIso: NOW,
        payload: { ok: true },
      }),
    (err) =>
      err instanceof InboundEventDeduperError && err.code === 'INVALID_TIMESTAMP'
  );
});

test('10. Canonical SHA-256 payload digest is deterministic across object key ordering', () => {
  const h1 = computePayloadSha256({ b: 2, a: 1, nested: { z: true, m: 'ok' } });
  const h2 = computePayloadSha256({ nested: { m: 'ok', z: true }, a: 1, b: 2 });
  const h3 = computePayloadSha256({ nested: { m: 'changed', z: true }, a: 1, b: 2 });

  assert.match(h1, /^[0-9a-f]{64}$/);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

// ---- Audit wave 2 regression tests (R-numbered) ----
const R2_CFG = { maxEntries: 100, ttlSeconds: 300, replayWindowSeconds: 300, maxFutureSkewSeconds: 300 };

test('R1. A first-seen event cannot be stored with a status other than ACCEPTED', () => {
  const store = createInMemoryInboundEventDeduper(R2_CFG);
  assert.throws(
    () =>
      store.checkAndRecord({
        provider: 'razorpay',
        eventId: 'evt_r2_1',
        eventTimestampUtcIso: '2027-01-01T00:00:00Z',
        nowUtcIso: '2027-01-01T00:00:00Z',
        payload: '{"a":1}',
        initialStatus: 'PROCESSED' as any,
      }),
    (e: unknown) => e instanceof InboundEventDeduperError && e.code === 'INVALID_INITIAL_STATUS',
  );
});

test('R2. A TTL shorter than the replay window is rejected at construction (prevents double processing)', () => {
  assert.throws(
    () => createInMemoryInboundEventDeduper({ maxEntries: 100, ttlSeconds: 60, replayWindowSeconds: 3600 }),
    (e: unknown) => e instanceof InboundEventDeduperError && e.code === 'INVALID_CONFIG',
  );
});

test('R3. An event older than the replay window is rejected even after its dedupe record would expire', () => {
  const store = createInMemoryInboundEventDeduper(R2_CFG);
  store.checkAndRecord({
    provider: 'razorpay',
    eventId: 'evt_r2_3',
    eventTimestampUtcIso: '2027-01-01T00:00:00Z',
    nowUtcIso: '2027-01-01T00:00:00Z',
    payload: '{"a":1}',
  });
  const replay = store.checkAndRecord({
    provider: 'razorpay',
    eventId: 'evt_r2_3',
    eventTimestampUtcIso: '2027-01-01T00:00:00Z',
    nowUtcIso: '2027-01-01T00:05:01Z',
    payload: '{"a":1}',
  });
  assert.equal(replay.shouldProcess, false);
  assert.equal(replay.outcome, 'EXPIRED_REPLAY');
});

test('R4. Non-plain payload values (BigInt, Map) are rejected instead of colliding with other values', () => {
  assert.throws(
    () => computePayloadSha256({ a: 1n } as any),
    (e: unknown) => e instanceof InboundEventDeduperError && e.code === 'INVALID_PAYLOAD',
  );
  assert.throws(
    () => computePayloadSha256({ m: new Map([[1, 2]]) } as any),
    (e: unknown) => e instanceof InboundEventDeduperError && e.code === 'INVALID_PAYLOAD',
  );
});

test('R5. Out-of-range clock times such as T24:00:00Z in the event timestamp are rejected', () => {
  const store = createInMemoryInboundEventDeduper(R2_CFG);
  assert.throws(
    () =>
      store.checkAndRecord({
        provider: 'razorpay',
        eventId: 'evt_r2_5',
        eventTimestampUtcIso: '2027-01-01T24:00:00Z',
        nowUtcIso: '2027-01-02T00:00:00Z',
        payload: '{}',
      }),
    (e: unknown) => e instanceof InboundEventDeduperError && e.code === 'INVALID_TIMESTAMP',
  );
});
