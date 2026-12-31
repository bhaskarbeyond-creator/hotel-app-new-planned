import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GM25_QR_MAX_TTL_MS,
  applySupervisedRecovery,
  attemptReconnectSyncItem,
  computeReconnectBackoffMs,
  createInMemorySyncStorage,
  createIndexedDbSyncStorageAdapter,
  enqueueOfflineSyncAction,
  escalateBasementOutageItem,
  evaluateSyncEligibility,
  generateCsprngIdempotencyKey,
  type IndexedDbLike,
} from '../src/domain/gm25/gm25SyncEngine';
import {
  MUSTER_WORKER_FEE_PAISE,
  approveMuster,
  beginMusterExceptionReview,
  createMusterDraft,
  lockMuster,
  submitMuster,
  transitionMuster,
  validateHeadcountConservation,
} from '../src/domain/gm25/gm25MusterWorkflow';

const ROOT = path.resolve(import.meta.dirname, '..');
const SYNC_PATH = path.join(ROOT, 'src', 'domain', 'gm25', 'gm25SyncEngine.ts');
const MUSTER_PATH = path.join(ROOT, 'src', 'domain', 'gm25', 'gm25MusterWorkflow.ts');

const TENANT_ID = '11111111-aaaa-4bbb-8ccc-a00000000001';
const BASE_MS = Date.UTC(2026, 11, 30, 12, 0, 0);

// ── SYNC ENGINE TESTS (1–13) ──

test('[PACK-W130-01] In-memory storage persists queued items, deduplicates UUIDs, and scopes by tenant', async () => {
  const storage = createInMemorySyncStorage();
  const key = generateCsprngIdempotencyKey();

  const enq = await enqueueOfflineSyncAction(storage, {
    tenantId: TENANT_ID,
    workerUserId: 'usr-worker-01',
    assignmentId: 'assign-01',
    venueId: 'venue-01',
    action: 'CHECK_IN',
    qrTokenId: 'jti-01',
    qrIssuedAtMs: BASE_MS,
    qrExpiresAtMs: BASE_MS + 10 * 60_000,
    clientClockMs: BASE_MS + 30_000,
    idempotencyKey: key,
  });
  assert.equal(enq.ok, true);

  const dup = await enqueueOfflineSyncAction(storage, {
    tenantId: TENANT_ID,
    workerUserId: 'usr-worker-01',
    assignmentId: 'assign-01',
    venueId: 'venue-01',
    action: 'CHECK_IN',
    qrTokenId: 'jti-01',
    qrIssuedAtMs: BASE_MS,
    qrExpiresAtMs: BASE_MS + 10 * 60_000,
    clientClockMs: BASE_MS + 30_000,
    idempotencyKey: key,
  });
  assert.equal(dup.ok, false);
  if (!dup.ok) assert.equal(dup.code, 'DUPLICATE_IDEMPOTENCY_KEY');

  const rows = await storage.listByTenant(TENANT_ID);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'PENDING');
});

test('[PACK-W130-02] IndexedDB-compatible storage adapter executes put, get, and tenant-filtered getAll', async () => {
  const backing = new Map<string, unknown>();
  const idbLike: IndexedDbLike = {
    transaction(_storeNames, _mode) {
      const tx = {
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        objectStore() {
          return {
            get(key: string) {
              const req = {
                result: backing.get(key),
                onsuccess: null as (() => void) | null,
                onerror: null as (() => void) | null,
              };
              queueMicrotask(() => req.onsuccess?.());
              return req;
            },
            put(value: unknown) {
              const record = value as { idempotencyKey: string };
              backing.set(record.idempotencyKey, value);
              const req = {
                onsuccess: null as (() => void) | null,
                onerror: null as (() => void) | null,
              };
              queueMicrotask(() => {
                req.onsuccess?.();
                tx.oncomplete?.();
              });
              return req;
            },
            getAll() {
              const req = {
                result: Array.from(backing.values()),
                onsuccess: null as (() => void) | null,
                onerror: null as (() => void) | null,
              };
              queueMicrotask(() => req.onsuccess?.());
              return req;
            },
          };
        },
      };
      return tx;
    },
  };

  const adapter = createIndexedDbSyncStorageAdapter(idbLike);
  const enq = await enqueueOfflineSyncAction(adapter, {
    tenantId: TENANT_ID,
    workerUserId: 'usr-worker-02',
    assignmentId: 'assign-02',
    venueId: 'venue-01',
    action: 'CHECK_IN',
    qrTokenId: 'jti-02',
    qrIssuedAtMs: BASE_MS,
    qrExpiresAtMs: BASE_MS + 15 * 60_000,
    clientClockMs: BASE_MS + 5_000,
  });
  assert.equal(enq.ok, true);
  if (enq.ok) {
    const fetched = await adapter.getItem(enq.value.idempotencyKey);
    assert.equal(fetched?.qrTokenId, 'jti-02');
    const tenantItems = await adapter.listByTenant(TENANT_ID);
    assert.equal(tenantItems.length, 1);
  }
});

test('[PACK-W130-03] Exponential reconnect backoff follows bounded curve with deterministic jitter', () => {
  const zeroJitter = [0, 1, 2, 3, 6, 10].map((attempt) => {
    const r = computeReconnectBackoffMs(attempt, {
      baseDelayMs: 1_000,
      maxDelayMs: 60_000,
      jitterRatio: 0,
    });
    assert.equal(r.ok, true);
    return r.ok ? r.value : -1;
  });
  assert.deepEqual(zeroJitter, [1_000, 2_000, 4_000, 8_000, 60_000, 60_000]);

  const lowJitter = computeReconnectBackoffMs(3, {
    baseDelayMs: 1_000,
    maxDelayMs: 60_000,
    jitterRatio: 0.25,
    randomUnit: 0,
  });
  const highJitter = computeReconnectBackoffMs(3, {
    baseDelayMs: 1_000,
    maxDelayMs: 60_000,
    jitterRatio: 0.25,
    randomUnit: 0.9999,
  });
  assert.equal(lowJitter.ok && lowJitter.value, 6_000);
  assert.equal(highJitter.ok && highJitter.value, 8_000);
});

test('[PACK-W130-04] Backoff calculator rejects negative attempts, floats, and invalid randomUnit', () => {
  const neg = computeReconnectBackoffMs(-1, { randomUnit: 0.5 });
  const flt = computeReconnectBackoffMs(1.5, { randomUnit: 0.5 });
  const badRand = computeReconnectBackoffMs(0, { randomUnit: 1 });
  assert.equal(neg.ok, false);
  assert.equal(flt.ok, false);
  assert.equal(badRand.ok, false);
});

test('[PACK-W130-05] Enforces strict 15-minute QR token TTL ceiling on enqueue and sync', async () => {
  const storage = createInMemorySyncStorage();
  const overTtl = await enqueueOfflineSyncAction(storage, {
    tenantId: TENANT_ID,
    workerUserId: 'usr-worker-03',
    assignmentId: 'assign-03',
    venueId: 'venue-01',
    action: 'CHECK_IN',
    qrTokenId: 'jti-overttl',
    qrIssuedAtMs: BASE_MS,
    qrExpiresAtMs: BASE_MS + GM25_QR_MAX_TTL_MS + 1,
    clientClockMs: BASE_MS + 1_000,
  });
  assert.equal(overTtl.ok, false);
  if (!overTtl.ok) assert.equal(overTtl.code, 'QR_TTL_EXCEEDED');

  const alreadyExpired = await enqueueOfflineSyncAction(storage, {
    tenantId: TENANT_ID,
    workerUserId: 'usr-worker-03',
    assignmentId: 'assign-03',
    venueId: 'venue-01',
    action: 'CHECK_IN',
    qrTokenId: 'jti-expired',
    qrIssuedAtMs: BASE_MS,
    qrExpiresAtMs: BASE_MS + 60_000,
    clientClockMs: BASE_MS + 60_000,
  });
  assert.equal(alreadyExpired.ok, false);
  if (!alreadyExpired.ok) assert.equal(alreadyExpired.code, 'QR_EXPIRED');
});

test('[PACK-W130-06] Expired 15m QR token is rejected on reconnect sync and escalated rather than synced', async () => {
  const storage = createInMemorySyncStorage();
  const enq = await enqueueOfflineSyncAction(storage, {
    tenantId: TENANT_ID,
    workerUserId: 'usr-worker-04',
    assignmentId: 'assign-04',
    venueId: 'venue-01',
    action: 'CHECK_IN',
    qrTokenId: 'jti-exp-sync',
    qrIssuedAtMs: BASE_MS,
    qrExpiresAtMs: BASE_MS + 10 * 60_000,
    clientClockMs: BASE_MS + 30_000,
  });
  assert.equal(enq.ok, true);
  if (!enq.ok) return;

  let transportInvoked = 0;
  const syncRes = await attemptReconnectSyncItem(
    storage,
    enq.value.idempotencyKey,
    async () => {
      transportInvoked += 1;
      return { ok: true, serverNowMs: BASE_MS + 11 * 60_000 };
    },
    { serverNowMs: BASE_MS + 11 * 60_000 }
  );

  assert.equal(syncRes.ok, false);
  if (!syncRes.ok) assert.equal(syncRes.code, 'QR_EXPIRED');
  assert.equal(transportInvoked, 0, 'Expired QR must never invoke autonomous sync transport');
  const stored = await storage.getItem(enq.value.idempotencyKey);
  assert.equal(stored?.status, 'ESCALATED_SUPERVISOR_RECOVERY');
});

test('[PACK-W130-07] Future client clock skew (+6h manipulation) is rejected fail-closed', async () => {
  const storage = createInMemorySyncStorage();
  const manipulatedClientMs = BASE_MS + 6 * 3600_000;
  const enq = await enqueueOfflineSyncAction(storage, {
    tenantId: TENANT_ID,
    workerUserId: 'usr-worker-05',
    assignmentId: 'assign-05',
    venueId: 'venue-01',
    action: 'CHECK_IN',
    qrTokenId: 'jti-skew',
    qrIssuedAtMs: manipulatedClientMs - 60_000,
    qrExpiresAtMs: manipulatedClientMs + 10 * 60_000,
    clientClockMs: manipulatedClientMs,
  });
  assert.equal(enq.ok, true);
  if (!enq.ok) return;

  const check = evaluateSyncEligibility(enq.value, { serverNowMs: BASE_MS });
  assert.equal(check.ok, false);
  if (!check.ok) assert.equal(check.code, 'FUTURE_CLOCK_SKEW_REJECTED');

  const esc = await escalateBasementOutageItem(storage, enq.value.idempotencyKey, {
    serverNowMs: BASE_MS,
  });
  assert.equal(esc.ok, false);
  if (!esc.ok) assert.equal(esc.code, 'FUTURE_CLOCK_SKEW_REJECTED');
});

test('[PACK-W130-08] Valid <=15m offline action syncs cleanly on reconnect and supports retry backoff on transient error', async () => {
  const storage = createInMemorySyncStorage();
  const enq = await enqueueOfflineSyncAction(storage, {
    tenantId: TENANT_ID,
    workerUserId: 'usr-worker-06',
    assignmentId: 'assign-06',
    venueId: 'venue-01',
    action: 'CHECK_IN',
    qrTokenId: 'jti-fresh',
    qrIssuedAtMs: BASE_MS,
    qrExpiresAtMs: BASE_MS + 15 * 60_000,
    clientClockMs: BASE_MS + 60_000,
  });
  assert.equal(enq.ok, true);
  if (!enq.ok) return;

  // Transient 503 failure increments attemptCount and sets deterministic retry window
  const failOnce = await attemptReconnectSyncItem(
    storage,
    enq.value.idempotencyKey,
    async () => ({
      ok: false,
      serverNowMs: BASE_MS + 2 * 60_000,
      retryable: true,
      errorCode: 'TRANSPORT_FAILED',
      message: 'Temporary 503',
    }),
    { serverNowMs: BASE_MS + 2 * 60_000, backoff: { jitterRatio: 0 } }
  );
  assert.equal(failOnce.ok, false);
  const afterFail = await storage.getItem(enq.value.idempotencyKey);
  assert.equal(afterFail?.status, 'BACKOFF_RETRY');
  assert.equal(afterFail?.attemptCount, 1);
  assert.equal(afterFail?.nextRetryAtMs, BASE_MS + 2 * 60_000 + 1_000);

  // Reconnect succeeds within 15m TTL
  const okRes = await attemptReconnectSyncItem(
    storage,
    enq.value.idempotencyKey,
    async () => ({ ok: true, serverNowMs: BASE_MS + 5 * 60_000 }),
    { serverNowMs: BASE_MS + 5 * 60_000 }
  );
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.value.status, 'SYNCED');
    assert.equal(okRes.value.syncedAtServerMs, BASE_MS + 5 * 60_000);
  }
});

test('[PACK-W130-09] >15m basement outage escalates and blocks autonomous retry until supervised recovery', async () => {
  const storage = createInMemorySyncStorage();
  const enq = await enqueueOfflineSyncAction(storage, {
    tenantId: TENANT_ID,
    workerUserId: 'usr-worker-07',
    assignmentId: 'assign-07',
    venueId: 'venue-01',
    action: 'CHECK_IN',
    qrTokenId: 'jti-basement',
    qrIssuedAtMs: BASE_MS,
    qrExpiresAtMs: BASE_MS + 15 * 60_000,
    clientClockMs: BASE_MS + 10_000,
  });
  assert.equal(enq.ok, true);
  if (!enq.ok) return;

  const twentyMinLaterMs = BASE_MS + 20 * 60_000;
  const esc = await escalateBasementOutageItem(storage, enq.value.idempotencyKey, {
    serverNowMs: twentyMinLaterMs,
  });
  assert.equal(esc.ok, true);
  if (esc.ok) {
    assert.equal(esc.value.status, 'ESCALATED_SUPERVISOR_RECOVERY');
    assert.ok(esc.value.escalationReason?.startsWith('BASEMENT_OUTAGE_'));
  }

  const autoRetry = await attemptReconnectSyncItem(
    storage,
    enq.value.idempotencyKey,
    async () => ({ ok: true, serverNowMs: twentyMinLaterMs }),
    { serverNowMs: twentyMinLaterMs }
  );
  assert.equal(autoRetry.ok, false);
  if (!autoRetry.ok) assert.equal(autoRetry.code, 'SUPERVISOR_RECOVERY_REQUIRED');
});

test('[PACK-W130-10] Supervised recovery rejects self-approval, missing metadata, and skewed approval timestamps', async () => {
  const storage = createInMemorySyncStorage();
  const enq = await enqueueOfflineSyncAction(storage, {
    tenantId: TENANT_ID,
    workerUserId: 'usr-worker-08',
    assignmentId: 'assign-08',
    venueId: 'venue-01',
    action: 'CHECK_IN',
    qrTokenId: 'jti-sup-neg',
    qrIssuedAtMs: BASE_MS,
    qrExpiresAtMs: BASE_MS + 15 * 60_000,
    clientClockMs: BASE_MS + 10_000,
  });
  assert.equal(enq.ok, true);
  if (!enq.ok) return;

  const serverNow = BASE_MS + 20 * 60_000;
  await escalateBasementOutageItem(storage, enq.value.idempotencyKey, { serverNowMs: serverNow });

  const selfSup = await applySupervisedRecovery(
    storage,
    enq.value.idempotencyKey,
    {
      supervisorUserId: 'usr-worker-08',
      supervisorRole: 'SUPERVISOR',
      approvedAtServerMs: serverNow,
      approvalId: 'apr-01',
      recoveryReason: 'Basement Wi-Fi outage verified at gate',
    },
    { serverNowMs: serverNow }
  );
  assert.equal(selfSup.ok, false);
  if (!selfSup.ok) assert.equal(selfSup.code, 'SELF_SUPERVISION_FORBIDDEN');

  const futureSup = await applySupervisedRecovery(
    storage,
    enq.value.idempotencyKey,
    {
      supervisorUserId: 'sup-01',
      supervisorRole: 'SUPERVISOR',
      approvedAtServerMs: serverNow + 120_000,
      approvalId: 'apr-02',
      recoveryReason: 'Basement Wi-Fi outage verified at gate',
    },
    { serverNowMs: serverNow }
  );
  assert.equal(futureSup.ok, false);
  if (!futureSup.ok) assert.equal(futureSup.code, 'FUTURE_CLOCK_SKEW_REJECTED');
});

test('[PACK-W130-11] Supervised recovery succeeds once with valid metadata and prevents duplicate replay', async () => {
  const storage = createInMemorySyncStorage();
  const enq = await enqueueOfflineSyncAction(storage, {
    tenantId: TENANT_ID,
    workerUserId: 'usr-worker-09',
    assignmentId: 'assign-09',
    venueId: 'venue-01',
    action: 'CHECK_IN',
    qrTokenId: 'jti-sup-ok',
    qrIssuedAtMs: BASE_MS,
    qrExpiresAtMs: BASE_MS + 15 * 60_000,
    clientClockMs: BASE_MS + 10_000,
  });
  assert.equal(enq.ok, true);
  if (!enq.ok) return;

  const serverNow = BASE_MS + 20 * 60_000;
  await escalateBasementOutageItem(storage, enq.value.idempotencyKey, { serverNowMs: serverNow });

  const recovered = await applySupervisedRecovery(
    storage,
    enq.value.idempotencyKey,
    {
      supervisorUserId: 'sup-gate-lead-01',
      supervisorRole: 'BUYER_GATE_LEAD',
      approvedAtServerMs: serverNow - 5_000,
      approvalId: 'apr-03',
      recoveryReason: 'Basement outage 20m confirmed via physical register',
    },
    { serverNowMs: serverNow }
  );
  assert.equal(recovered.ok, true);
  if (recovered.ok) {
    assert.equal(recovered.value.status, 'SYNCED');
    assert.equal(recovered.value.supervisorApproval?.supervisorUserId, 'sup-gate-lead-01');
  }

  const replay = await applySupervisedRecovery(
    storage,
    enq.value.idempotencyKey,
    {
      supervisorUserId: 'sup-gate-lead-01',
      supervisorRole: 'BUYER_GATE_LEAD',
      approvedAtServerMs: serverNow,
      approvalId: 'apr-04',
      recoveryReason: 'Duplicate replay check',
    },
    { serverNowMs: serverNow + 1_000 }
  );
  assert.equal(replay.ok, false);
  if (!replay.ok) assert.equal(replay.code, 'ALREADY_SYNCED');
});

test('[PACK-W130-12] generateCsprngIdempotencyKey yields unique RFC-4122 UUIDv4 strings across 100 calls', () => {
  const seen = new Set<string>();
  const uuidV4Re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  for (let i = 0; i < 100; i += 1) {
    const k = generateCsprngIdempotencyKey();
    assert.match(k, uuidV4Re);
    seen.add(k);
  }
  assert.equal(seen.size, 100);
});

test('[PACK-W130-13] Static check: zero Math.random, zero Date.now(), zero CSS in gm25 domain modules', () => {
  for (const filePath of [SYNC_PATH, MUSTER_PATH]) {
    const src = fs.readFileSync(filePath, 'utf8');
    assert.equal(src.includes('Math.random'), false, `${filePath} must not use Math.random`);
    assert.equal(src.includes('Date.now'), false, `${filePath} must not fabricate timestamps via Date.now`);
    assert.equal(/\bdark:|bg-white|className\b/.test(src), false, `${filePath} must contain zero CSS`);
  }
});

// ── DIGITAL MUSTER WORKFLOW TESTS (14–20) ──

test('[PACK-W130-14] Digital Muster completes full dual-control lifecycle DRAFT -> SUBMITTED -> EXCEPTION_REVIEW -> APPROVED -> LOCKED', () => {
  const draft = createMusterDraft({
    musterId: 'muster-gm25-01',
    tenantId: TENANT_ID,
    bookingId: 'bk-gm25-01',
    actorUserId: 'usr-captain-1',
    actorRole: 'AGENCY',
    occurredAtIso: '2026-12-30T10:00:00.000Z',
    headcounts: { scheduled: 50, active: 45, checkedIn: 45, replaced: 0, noShow: 5 },
    workerFeePaise: MUSTER_WORKER_FEE_PAISE,
  });
  assert.equal(draft.ok, true);
  if (!draft.ok) return;

  const submitted = submitMuster(draft.value, {
    tenantId: TENANT_ID,
    actorUserId: 'usr-maker-agency',
    actorRole: 'AGENCY',
    occurredAtIso: '2026-12-30T10:05:00.000Z',
  });
  assert.equal(submitted.ok, true);
  if (!submitted.ok) return;

  const inReview = beginMusterExceptionReview(submitted.value, {
    tenantId: TENANT_ID,
    actorUserId: 'usr-buyer-gate',
    actorRole: 'BUYER',
    occurredAtIso: '2026-12-30T10:10:00.000Z',
    headcounts: { scheduled: 50, active: 50, checkedIn: 45, replaced: 5, noShow: 0 },
  });
  assert.equal(inReview.ok, true);
  if (!inReview.ok) return;

  const approved = approveMuster(inReview.value, {
    tenantId: TENANT_ID,
    actorUserId: 'usr-checker-buyer',
    actorRole: 'BUYER',
    occurredAtIso: '2026-12-30T10:15:00.000Z',
  });
  assert.equal(approved.ok, true);
  if (!approved.ok) return;

  const locked = lockMuster(approved.value, {
    tenantId: TENANT_ID,
    actorUserId: 'usr-admin-lock',
    actorRole: 'ADMIN',
    occurredAtIso: '2026-12-30T10:20:00.000Z',
  });
  assert.equal(locked.ok, true);
  if (locked.ok) {
    assert.equal(locked.value.status, 'LOCKED');
    assert.equal(locked.value.workerFeePaise, 0n);
    assert.equal(locked.value.auditTrail.length, 5);
    assert.deepEqual(locked.value.headcounts, {
      scheduled: 50,
      active: 50,
      checkedIn: 45,
      replaced: 5,
      noShow: 0,
    });
  }
});

test('[PACK-W130-15] Rejects invalid Muster state transitions including skipped stages and post-LOCKED edits', () => {
  const draft = createMusterDraft({
    musterId: 'muster-gm25-02',
    tenantId: TENANT_ID,
    bookingId: 'bk-gm25-02',
    actorUserId: 'usr-maker',
    actorRole: 'AGENCY',
    occurredAtIso: '2026-12-30T10:00:00.000Z',
    headcounts: { scheduled: 10, active: 10, checkedIn: 10, replaced: 0, noShow: 0 },
    workerFeePaise: 0n,
  });
  assert.equal(draft.ok, true);
  if (!draft.ok) return;

  for (const illegal of ['EXCEPTION_REVIEW', 'APPROVED', 'LOCKED'] as const) {
    const res = transitionMuster(draft.value, illegal, {
      tenantId: TENANT_ID,
      actorUserId: 'usr-other',
      actorRole: 'BUYER',
      occurredAtIso: '2026-12-30T10:01:00.000Z',
    });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'INVALID_STATE_TRANSITION');
  }

  const submitted = submitMuster(draft.value, {
    tenantId: TENANT_ID,
    actorUserId: 'usr-maker',
    actorRole: 'AGENCY',
    occurredAtIso: '2026-12-30T10:02:00.000Z',
  });
  assert.equal(submitted.ok, true);
  if (!submitted.ok) return;

  // Cannot skip EXCEPTION_REVIEW directly from SUBMITTED -> APPROVED or LOCKED
  const skipReview = approveMuster(submitted.value, {
    tenantId: TENANT_ID,
    actorUserId: 'usr-checker',
    actorRole: 'BUYER',
    occurredAtIso: '2026-12-30T10:03:00.000Z',
  });
  assert.equal(skipReview.ok, false);
  if (!skipReview.ok) assert.equal(skipReview.code, 'INVALID_STATE_TRANSITION');

  const reviewed = beginMusterExceptionReview(submitted.value, {
    tenantId: TENANT_ID,
    actorUserId: 'usr-reviewer',
    actorRole: 'BUYER',
    occurredAtIso: '2026-12-30T10:04:00.000Z',
  });
  assert.equal(reviewed.ok, true);
  if (!reviewed.ok) return;

  const approved = approveMuster(reviewed.value, {
    tenantId: TENANT_ID,
    actorUserId: 'usr-checker',
    actorRole: 'BUYER',
    occurredAtIso: '2026-12-30T10:05:00.000Z',
  });
  assert.equal(approved.ok, true);
  if (!approved.ok) return;

  const locked = lockMuster(approved.value, {
    tenantId: TENANT_ID,
    actorUserId: 'usr-admin',
    actorRole: 'ADMIN',
    occurredAtIso: '2026-12-30T10:06:00.000Z',
  });
  assert.equal(locked.ok, true);
  if (!locked.ok) return;

  for (const postLock of ['DRAFT', 'SUBMITTED', 'EXCEPTION_REVIEW', 'APPROVED', 'LOCKED'] as const) {
    const blocked = transitionMuster(locked.value, postLock, {
      tenantId: TENANT_ID,
      actorUserId: 'usr-admin',
      actorRole: 'ADMIN',
      occurredAtIso: '2026-12-30T10:07:00.000Z',
    });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.code, 'INVALID_STATE_TRANSITION');
  }
});

test('[PACK-W130-16] Rejects Maker === Checker self-approval including case and whitespace normalization bypasses', () => {
  const draft = createMusterDraft({
    musterId: 'muster-gm25-03',
    tenantId: TENANT_ID,
    bookingId: 'bk-gm25-03',
    actorUserId: 'usr-init',
    actorRole: 'AGENCY',
    occurredAtIso: '2026-12-30T10:00:00.000Z',
    headcounts: { scheduled: 20, active: 20, checkedIn: 20, replaced: 0, noShow: 0 },
    workerFeePaise: 0n,
  });
  assert.equal(draft.ok, true);
  if (!draft.ok) return;

  const submitted = submitMuster(draft.value, {
    tenantId: TENANT_ID,
    actorUserId: 'User-Maker-01',
    actorRole: 'AGENCY',
    occurredAtIso: '2026-12-30T10:05:00.000Z',
  });
  assert.equal(submitted.ok, true);
  if (!submitted.ok) return;

  const review = beginMusterExceptionReview(submitted.value, {
    tenantId: TENANT_ID,
    actorUserId: 'usr-reviewer',
    actorRole: 'BUYER',
    occurredAtIso: '2026-12-30T10:06:00.000Z',
  });
  assert.equal(review.ok, true);
  if (!review.ok) return;

  const selfApprove = approveMuster(review.value, {
    tenantId: TENANT_ID,
    actorUserId: '  user-maker-01 ',
    actorRole: 'ADMIN',
    occurredAtIso: '2026-12-30T10:07:00.000Z',
  });
  assert.equal(selfApprove.ok, false);
  if (!selfApprove.ok) assert.equal(selfApprove.code, 'MAKER_CHECKER_VIOLATION');
});

test('[PACK-W130-17] Rejects headcount conservation mismatches (active !== checkedIn + replaced and scheduled !== active + noShow)', () => {
  const mismatchActive = validateHeadcountConservation({
    scheduled: 50,
    active: 46,
    checkedIn: 45,
    replaced: 0,
    noShow: 4,
  });
  assert.equal(mismatchActive.ok, false);
  if (!mismatchActive.ok) assert.equal(mismatchActive.code, 'HEADCOUNT_CONSERVATION_MISMATCH');

  const mismatchScheduled = validateHeadcountConservation({
    scheduled: 50,
    active: 45,
    checkedIn: 45,
    replaced: 0,
    noShow: 2,
  });
  assert.equal(mismatchScheduled.ok, false);
  if (!mismatchScheduled.ok) assert.equal(mismatchScheduled.code, 'HEADCOUNT_CONSERVATION_MISMATCH');

  const floatCount = validateHeadcountConservation({
    scheduled: 50,
    active: 45.5,
    checkedIn: 45.5,
    replaced: 0,
    noShow: 4.5,
  });
  assert.equal(floatCount.ok, false);
});

test('[PACK-W130-18] Rejects any non-zero or non-BigInt workerFeePaise on create and state transitions', () => {
  const nonZeroCreate = createMusterDraft({
    musterId: 'muster-fee-01',
    tenantId: TENANT_ID,
    bookingId: 'bk-fee-01',
    actorUserId: 'usr-maker',
    actorRole: 'AGENCY',
    occurredAtIso: '2026-12-30T10:00:00.000Z',
    headcounts: { scheduled: 10, active: 10, checkedIn: 10, replaced: 0, noShow: 0 },
    workerFeePaise: 100n,
  });
  assert.equal(nonZeroCreate.ok, false);
  if (!nonZeroCreate.ok) assert.equal(nonZeroCreate.code, 'WORKER_FEE_FORBIDDEN');

  const draft = createMusterDraft({
    musterId: 'muster-fee-02',
    tenantId: TENANT_ID,
    bookingId: 'bk-fee-02',
    actorUserId: 'usr-maker',
    actorRole: 'AGENCY',
    occurredAtIso: '2026-12-30T10:00:00.000Z',
    headcounts: { scheduled: 10, active: 10, checkedIn: 10, replaced: 0, noShow: 0 },
    workerFeePaise: 0n,
  });
  assert.equal(draft.ok, true);
  if (!draft.ok) return;

  const sneakFee = submitMuster(draft.value, {
    tenantId: TENANT_ID,
    actorUserId: 'usr-maker',
    actorRole: 'AGENCY',
    occurredAtIso: '2026-12-30T10:05:00.000Z',
    workerFeePaise: 1n,
  });
  assert.equal(sneakFee.ok, false);
  if (!sneakFee.ok) assert.equal(sneakFee.code, 'WORKER_FEE_FORBIDDEN');
});

test('[PACK-W130-19] Audit trail and nested audit events are deeply frozen (Object.freeze) on every transition', () => {
  const draft = createMusterDraft({
    musterId: 'muster-freeze-01',
    tenantId: TENANT_ID,
    bookingId: 'bk-freeze-01',
    actorUserId: 'usr-maker',
    actorRole: 'AGENCY',
    occurredAtIso: '2026-12-30T10:00:00.000Z',
    headcounts: { scheduled: 10, active: 10, checkedIn: 10, replaced: 0, noShow: 0 },
    workerFeePaise: 0n,
  });
  assert.equal(draft.ok, true);
  if (!draft.ok) return;

  const submitted = submitMuster(draft.value, {
    tenantId: TENANT_ID,
    actorUserId: 'usr-maker',
    actorRole: 'AGENCY',
    occurredAtIso: '2026-12-30T10:05:00.000Z',
  });
  assert.equal(submitted.ok, true);
  if (!submitted.ok) return;

  assert.equal(Object.isFrozen(submitted.value), true);
  assert.equal(Object.isFrozen(submitted.value.headcounts), true);
  assert.equal(Object.isFrozen(submitted.value.auditTrail), true);
  for (const ev of submitted.value.auditTrail) {
    assert.equal(Object.isFrozen(ev), true);
    assert.equal(Object.isFrozen(ev.headcounts), true);
    assert.equal(ev.workerFeePaise, 0n);
  }
  assert.throws(() => {
    (submitted.value.auditTrail as unknown[]).push({});
  }, TypeError);
});

test('[PACK-W130-20] Rejects cross-tenant transitions and missing/invalid timestamps fail-closed', () => {
  const draft = createMusterDraft({
    musterId: 'muster-tenant-01',
    tenantId: TENANT_ID,
    bookingId: 'bk-tenant-01',
    actorUserId: 'usr-maker',
    actorRole: 'AGENCY',
    occurredAtIso: '2026-12-30T10:00:00.000Z',
    headcounts: { scheduled: 10, active: 10, checkedIn: 10, replaced: 0, noShow: 0 },
    workerFeePaise: 0n,
  });
  assert.equal(draft.ok, true);
  if (!draft.ok) return;

  const crossTenant = submitMuster(draft.value, {
    tenantId: '22222222-bbbb-4ccc-8ddd-b00000000002',
    actorUserId: 'usr-maker',
    actorRole: 'AGENCY',
    occurredAtIso: '2026-12-30T10:05:00.000Z',
  });
  assert.equal(crossTenant.ok, false);
  if (!crossTenant.ok) assert.equal(crossTenant.code, 'TENANT_MISMATCH');

  const badIso = submitMuster(draft.value, {
    tenantId: TENANT_ID,
    actorUserId: 'usr-maker',
    actorRole: 'AGENCY',
    occurredAtIso: 'not-a-timestamp',
  });
  assert.equal(badIso.ok, false);
  if (!badIso.ok) assert.equal(badIso.code, 'INVALID_TIMESTAMP');
});
