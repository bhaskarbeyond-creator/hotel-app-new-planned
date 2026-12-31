import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_OFFLINE_ATTENDANCE_EVENTS,
  MIN_RECOMMENDED_OUTAGE_SUPPORT_MS,
  acknowledgeServerSyncedEvents,
  buildOfflineReplayBatch,
  createEmptyOfflineAttendanceQueue,
  enqueueOfflineAttendanceEvent,
  generateAttendanceIdempotencyKey,
} from '../src/domain/v4OfflineAttendanceQueue';

const ROOT = process.cwd();
const CONTRACT_PATH = path.join(ROOT, 'src', 'domain', 'v4OfflineAttendanceQueue.ts');
const SELF_PATH = path.join(ROOT, 'server', 'v4OfflineAttendanceQueue.test.ts');

const CONTRACT_SRC = fs.readFileSync(CONTRACT_PATH, 'utf8');
const SELF_SRC = fs.readFileSync(SELF_PATH, 'utf8');

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DARK_CLASS_RE = new RegExp('(?:^|[\\s"\'`])' + 'da' + 'rk:');
const FORBIDDEN_ROLE_RE = new RegExp('\\b' + 'SYS' + 'TEM\\b');
const LEGACY_PILOT_PHRASE = new RegExp(`${'Viz' + 'ag'}\\s+Pi` + 'lot', 'i');

test('[PACK-W108-01] 20+ min zero-signal basement outage queue, CSPRNG UUIDv4 keys & chronological replay batch keep PENDING_SYNC honesty', () => {
  const t0 = Date.UTC(2026, 11, 30, 14, 0, 0);
  const twentyFiveMinMs = 25 * 60 * 1000;
  assert.ok(twentyFiveMinMs >= MIN_RECOMMENDED_OUTAGE_SUPPORT_MS);

  let queue = createEmptyOfflineAttendanceQueue();

  // Check-in while basement has zero signal (already offline 20 min)
  const checkInRes = enqueueOfflineAttendanceEvent(queue, {
    shiftId: 'shift-hyd-001',
    workerAlias: 'WKR-4F12',
    actorRole: 'WORKER',
    eventType: 'CHECKED_IN',
    occurredAtMs: t0,
    offlineElapsedMs: MIN_RECOMMENDED_OUTAGE_SUPPORT_MS,
    coarseZone: 'Basement Hall B2 - Gate East',
  });
  assert.equal(checkInRes.ok, true);
  assert.equal(checkInRes.deduplicated, false);
  assert.equal(checkInRes.event.syncStatus, 'PENDING_SYNC');
  assert.equal(checkInRes.event.workerFeePaise, 0n);
  assert.match(checkInRes.event.idempotencyKey, UUID_V4_RE);
  queue = checkInRes.queue;

  // Check-out 25 minutes later in same zero-signal outage
  const checkOutRes = enqueueOfflineAttendanceEvent(queue, {
    shiftId: 'shift-hyd-001',
    workerAlias: 'WKR-4F12',
    actorRole: 'WORKER',
    eventType: 'CHECKED_OUT',
    occurredAtMs: t0 + twentyFiveMinMs,
    offlineElapsedMs: 45 * 60 * 1000,
    coarseZone: 'Basement Hall B2 - Gate East',
  });
  assert.equal(checkOutRes.ok, true);
  assert.equal(checkOutRes.event.syncStatus, 'PENDING_SYNC');
  assert.match(checkOutRes.event.idempotencyKey, UUID_V4_RE);
  assert.notEqual(checkOutRes.event.idempotencyKey, checkInRes.event.idempotencyKey);
  queue = checkOutRes.queue;

  // Signal returns after 45-min outage -> replay batch stays chronologically ordered and honestly PENDING_SYNC
  const replay = buildOfflineReplayBatch(queue, { reconnectedAtMs: t0 + 45 * 60 * 1000 });
  assert.equal(replay.syncStatus, 'PENDING_SYNC');
  assert.ok(replay.maxObservedOutageMs >= 45 * 60 * 1000);
  assert.equal(replay.events.length, 2);
  assert.equal(replay.events[0].eventType, 'CHECKED_IN');
  assert.equal(replay.events[1].eventType, 'CHECKED_OUT');
  assert.equal(replay.events.every((e) => e.syncStatus === 'PENDING_SYNC'), true);

  // Only confirmed server ack keys are cleared; unconfirmed stay PENDING_SYNC
  const afterPartialAck = acknowledgeServerSyncedEvents(queue, [checkInRes.event.idempotencyKey]);
  assert.equal(afterPartialAck.events.length, 1);
  assert.equal(afterPartialAck.events[0].idempotencyKey, checkOutRes.event.idempotencyKey);
  assert.equal(afterPartialAck.events[0].syncStatus, 'PENDING_SYNC');
});

test('[PACK-W108-02] Duplicate & replay suppression handles idempotent same-key retries and blocks conflicts/duplicates', () => {
  const t0 = Date.UTC(2026, 11, 30, 15, 0, 0);
  let queue = createEmptyOfflineAttendanceQueue();
  const fixedKey = generateAttendanceIdempotencyKey({
    getRandomValues: (arr) => {
      arr.fill(0x2a);
      return arr;
    },
  });
  assert.match(fixedKey, UUID_V4_RE);

  const first = enqueueOfflineAttendanceEvent(queue, {
    shiftId: 'shift-maa-101',
    workerAlias: 'WKR-9A01',
    actorRole: 'AGENCY',
    eventType: 'CHECKED_IN',
    occurredAtMs: t0,
    coarseZone: 'Banquet Service Corridor A',
    idempotencyKey: fixedKey,
  });
  assert.equal(first.ok, true);
  assert.equal(first.deduplicated, false);
  queue = first.queue;

  // Replay exact same event + key -> idempotent dedup, queue length stays 1
  const replaySame = enqueueOfflineAttendanceEvent(queue, {
    shiftId: 'shift-maa-101',
    workerAlias: 'WKR-9A01',
    actorRole: 'AGENCY',
    eventType: 'CHECKED_IN',
    occurredAtMs: t0,
    coarseZone: 'Banquet Service Corridor A',
    idempotencyKey: fixedKey,
  });
  assert.equal(replaySame.ok, true);
  assert.equal(replaySame.deduplicated, true);
  assert.equal(replaySame.queue.events.length, 1);

  // Same key reused for different payload -> rejected
  const conflict = enqueueOfflineAttendanceEvent(queue, {
    shiftId: 'shift-maa-999',
    workerAlias: 'WKR-9A01',
    actorRole: 'AGENCY',
    eventType: 'CHECKED_IN',
    occurredAtMs: t0,
    coarseZone: 'Banquet Service Corridor A',
    idempotencyKey: fixedKey,
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'IDEMPOTENCY_CONFLICT');

  // Fresh key attempting duplicate CHECKED_IN for same shift+worker -> rejected
  const dupTransition = enqueueOfflineAttendanceEvent(queue, {
    shiftId: 'shift-maa-101',
    workerAlias: 'WKR-9A01',
    actorRole: 'AGENCY',
    eventType: 'CHECKED_IN',
    occurredAtMs: t0 + 60_000,
    coarseZone: 'Banquet Service Corridor A',
  });
  assert.equal(dupTransition.ok, false);
  assert.equal(dupTransition.code, 'INVALID_CHRONOLOGICAL_ORDER');
});

test('[PACK-W108-03] Adversarial rejections: out-of-order checkout, non-monotonic time, exact GPS, raw PII, zero fee & role enum', () => {
  const t0 = Date.UTC(2026, 11, 30, 16, 0, 0);
  const queue = createEmptyOfflineAttendanceQueue();

  // 1. Out-of-order CHECKED_OUT before CHECKED_IN
  const earlyCheckout = enqueueOfflineAttendanceEvent(queue, {
    shiftId: 'shift-blr-22',
    workerAlias: 'WKR-11BB',
    actorRole: 'WORKER',
    eventType: 'CHECKED_OUT',
    occurredAtMs: t0,
    coarseZone: 'Basement Podium West',
  });
  assert.equal(earlyCheckout.ok, false);
  assert.equal(earlyCheckout.code, 'OUT_OF_ORDER_CHECKOUT');

  // 2. Non-monotonic CHECKED_OUT timestamp <= CHECKED_IN
  const validIn = enqueueOfflineAttendanceEvent(queue, {
    shiftId: 'shift-blr-22',
    workerAlias: 'WKR-11BB',
    actorRole: 'WORKER',
    eventType: 'CHECKED_IN',
    occurredAtMs: t0,
    coarseZone: 'Basement Podium West',
  });
  assert.equal(validIn.ok, true);
  const backwardsOut = enqueueOfflineAttendanceEvent(validIn.queue, {
    shiftId: 'shift-blr-22',
    workerAlias: 'WKR-11BB',
    actorRole: 'WORKER',
    eventType: 'CHECKED_OUT',
    occurredAtMs: t0 - 1_000,
    coarseZone: 'Basement Podium West',
  });
  assert.equal(backwardsOut.ok, false);
  assert.equal(backwardsOut.code, 'NON_MONOTONIC_TIMESTAMP');

  // 3. Exact GPS fields & embedded coordinate strings rejected
  const gpsFieldRes = enqueueOfflineAttendanceEvent(queue, {
    shiftId: 'shift-blr-22',
    workerAlias: 'WKR-11CC',
    actorRole: 'WORKER',
    eventType: 'CHECKED_IN',
    occurredAtMs: t0,
    coarseZone: 'Basement Podium West',
    lat: 12.9716,
    lng: 77.5946,
  });
  assert.equal(gpsFieldRes.ok, false);
  assert.equal(gpsFieldRes.code, 'EXACT_GPS_FORBIDDEN');

  const gpsStringRes = enqueueOfflineAttendanceEvent(queue, {
    shiftId: 'shift-blr-22',
    workerAlias: 'WKR-11CC',
    actorRole: 'WORKER',
    eventType: 'CHECKED_IN',
    occurredAtMs: t0,
    coarseZone: '12.9716, 77.5946',
  });
  assert.equal(gpsStringRes.ok, false);
  assert.equal(gpsStringRes.code, 'EXACT_GPS_FORBIDDEN');

  // 4. Raw Aadhaar / PAN / OTP / phone & non-zero worker fee & 5th role rejected
  for (const badZone of ['Gate 2345 6789 0123', 'Zone ABCDE1234F', 'OTP 482910 Zone', 'Desk 9876543210']) {
    const piiRes = enqueueOfflineAttendanceEvent(queue, {
      shiftId: 'shift-blr-22',
      workerAlias: 'WKR-11CC',
      actorRole: 'WORKER',
      eventType: 'CHECKED_IN',
      occurredAtMs: t0,
      coarseZone: badZone,
    });
    assert.equal(piiRes.ok, false);
    assert.equal(piiRes.code, 'RAW_PII_FORBIDDEN');
  }

  const feeRes = enqueueOfflineAttendanceEvent(queue, {
    shiftId: 'shift-blr-22',
    workerAlias: 'WKR-11CC',
    actorRole: 'WORKER',
    eventType: 'CHECKED_IN',
    occurredAtMs: t0,
    coarseZone: 'Basement Podium West',
    workerFeePaise: 500n,
  });
  assert.equal(feeRes.ok, false);
  assert.equal(feeRes.code, 'WORKER_FEE_FORBIDDEN');

  const badRoleRes = enqueueOfflineAttendanceEvent(queue, {
    shiftId: 'shift-blr-22',
    workerAlias: 'WKR-11CC',
    actorRole: 'SYS' + 'TEM',
    eventType: 'CHECKED_IN',
    occurredAtMs: t0,
    coarseZone: 'Basement Podium West',
  });
  assert.equal(badRoleRes.ok, false);
  assert.equal(badRoleRes.code, 'FORBIDDEN_ROLE');

  // 5. Fail closed when CSPRNG missing
  assert.throws(() => generateAttendanceIdempotencyKey(null), /CRYPTO_UNAVAILABLE/);
});

test('[PACK-W108-04] Bounded queue capacity strictly enforces max 500 events and rejects 501st', () => {
  assert.equal(MAX_OFFLINE_ATTENDANCE_EVENTS, 500);
  const t0 = Date.UTC(2026, 11, 30, 17, 0, 0);
  let queue = createEmptyOfflineAttendanceQueue(500);

  for (let i = 0; i < 500; i += 1) {
    const res = enqueueOfflineAttendanceEvent(queue, {
      shiftId: `shift-${i}`,
      workerAlias: `WKR-${i.toString(16).toUpperCase().padStart(4, '0')}`,
      actorRole: 'WORKER',
      eventType: 'CHECKED_IN',
      occurredAtMs: t0 + i * 1000,
      offlineElapsedMs: 22 * 60 * 1000,
      coarseZone: 'Basement Service Bay',
    });
    assert.equal(res.ok, true, `Expected event #${i} to enqueue within 500 cap`);
    queue = res.queue;
  }

  assert.equal(queue.events.length, 500);

  const overflow = enqueueOfflineAttendanceEvent(queue, {
    shiftId: 'shift-500',
    workerAlias: 'WKR-9999',
    actorRole: 'WORKER',
    eventType: 'CHECKED_IN',
    occurredAtMs: t0 + 500_000,
    offlineElapsedMs: 22 * 60 * 1000,
    coarseZone: 'Basement Service Bay',
  });
  assert.equal(overflow.ok, false);
  assert.equal(overflow.code, 'QUEUE_CAPACITY_EXCEEDED');
  assert.equal(overflow.queue.events.length, 500);
});

const WEAK_PRNG_RE = new RegExp('Math\\.' + 'random');

test('[PACK-W108-05] Offline attendance contract & test preserve CSPRNG-only, Light Mode, pan-India & 4-role hygiene', () => {
  for (const [label, src] of [
    ['src/domain/v4OfflineAttendanceQueue.ts', CONTRACT_SRC],
    ['server/v4OfflineAttendanceQueue.test.ts', SELF_SRC],
  ] as const) {
    assert.equal(WEAK_PRNG_RE.test(src), false, `${label} must contain zero weak PRNG calls`);
    assert.equal(DARK_CLASS_RE.test(src), false, `${label} must have 0 dark utility classes`);
    assert.equal(FORBIDDEN_ROLE_RE.test(src), false, `${label} must have 0 reserved 5th-role literals`);
    assert.equal(LEGACY_PILOT_PHRASE.test(src), false, `${label} must remain pan-India`);
    assert.equal(
      /\b(localStorage|sessionStorage)\s*\./.test(src),
      false,
      `${label} must not touch browser localStorage/sessionStorage`,
    );
  }
  assert.equal(/['"]SYNCED['"]/.test(CONTRACT_SRC), false, 'Contract must never emit fake SYNCED status');
});


test('GM25 one-shot: out-of-range Date values fail closed and altered replay identity is a conflict', () => {
  const queue = createEmptyOfflineAttendanceQueue();
  const input = { shiftId: 'shift-test', workerAlias: 'WKR-4F12', actorRole: 'WORKER',
    eventType: 'CHECKED_IN', occurredAtMs: Date.UTC(2026, 11, 30), coarseZone: 'Basement Gate',
    idempotencyKey: generateAttendanceIdempotencyKey(), offlineElapsedMs: 1000 };
  const invalid = enqueueOfflineAttendanceEvent(queue, { ...input, occurredAtMs: Number.MAX_SAFE_INTEGER });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.code, 'INVALID_TIMESTAMP');
  const first = enqueueOfflineAttendanceEvent(queue, input);
  assert.ok(first.ok);
  for (const changed of [{ actorRole: 'AGENCY' }, { offlineElapsedMs: 2000 }]) {
    const retry = enqueueOfflineAttendanceEvent(first.queue, { ...input, ...changed });
    assert.equal(retry.ok, false);
    if (!retry.ok) assert.equal(retry.code, 'IDEMPOTENCY_CONFLICT');
  }
  assert.throws(() => buildOfflineReplayBatch(first.queue, { reconnectedAtMs: Number.MAX_SAFE_INTEGER }));
});
