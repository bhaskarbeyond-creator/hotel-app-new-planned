import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  MAX_SYNC_BATCH_EVENTS,
  type OfflineCheckinRawEvent,
  processOfflineCheckinSyncBatch,
} from './v4OfflineCheckinSyncQueue';

const MODULE_PATH = path.resolve(import.meta.dirname, 'v4OfflineCheckinSyncQueue.ts');

function makeEvent(overrides: Partial<OfflineCheckinRawEvent> = {}): OfflineCheckinRawEvent {
  return {
    clientEventId: 'evt-offline-001',
    tenantId: 'tenant-hyd-01',
    venueId: 'venue-banquet-b1',
    shiftId: 'shift-banquet-101',
    workerRef: 'worker-ref-01',
    actorRole: 'WORKER',
    eventKind: 'CHECK_IN',
    sequenceNo: 1,
    capturedAtUtc: '2027-01-01T08:00:00Z',
    geofenceZoneTag: 'BASEMENT_BANQUET_B1',
    geofenceVerifiedLocally: true,
    ...overrides,
  };
}

test('[V4-OCS-01] Replays valid monotonic offline check-in batch and enforces zero key-in-obj', () => {
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  const codeLines = src
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
  assert.equal(/\bin\s+[A-Za-z_$]/.test(codeLines), false);

  const res = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T12:00:00Z',
    strictRejectRawGps: true,
    events: [
      makeEvent({ clientEventId: 'evt-1', eventKind: 'CHECK_IN', sequenceNo: 1, capturedAtUtc: '2027-01-01T08:00:00Z' }),
      makeEvent({ clientEventId: 'evt-2', eventKind: 'CHECK_OUT', sequenceNo: 2, capturedAtUtc: '2027-01-01T11:30:00Z' }),
    ],
  });

  assert.equal(res.batchAccepted, true);
  assert.equal(res.appliedCount, 2);
  assert.equal(res.rejectedCount, 0);
  assert.equal(res.outcomes[0].status, 'APPLIED');
  assert.equal(res.outcomes[1].status, 'APPLIED');
});

test('[V4-OCS-02] Deduplicates identical duplicate clientEventId replay cleanly as DEDUPED_NOOP', () => {
  const firstRun = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T10:00:00Z',
    strictRejectRawGps: true,
    events: [makeEvent({ clientEventId: 'evt-idem-01', sequenceNo: 1 })],
  });
  const saved = firstRun.outcomes[0].persistedSummary;
  assert.ok(saved);

  const replayRun = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T10:05:00Z',
    strictRejectRawGps: true,
    events: [
      makeEvent({ clientEventId: 'evt-idem-01', sequenceNo: 1 }),
      makeEvent({ clientEventId: 'evt-idem-02', sequenceNo: 2, eventKind: 'CHECK_OUT' }),
    ],
    existingRecords: [saved],
  });

  assert.equal(replayRun.dedupedCount, 1);
  assert.equal(replayRun.appliedCount, 1);
  assert.equal(replayRun.outcomes[0].status, 'DEDUPED_NOOP');
  assert.equal(replayRun.outcomes[1].status, 'APPLIED');
});

test('[V4-OCS-03] Flags conflicting payload for existing clientEventId as CONFLICT_FLAGGED', () => {
  const firstRun = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T10:00:00Z',
    strictRejectRawGps: true,
    events: [makeEvent({ clientEventId: 'evt-conf-01', eventKind: 'CHECK_IN', sequenceNo: 1 })],
  });
  const saved = firstRun.outcomes[0].persistedSummary!;

  const conflictRun = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T10:05:00Z',
    strictRejectRawGps: true,
    events: [makeEvent({ clientEventId: 'evt-conf-01', eventKind: 'CHECK_OUT', sequenceNo: 1 })],
    existingRecords: [saved],
  });

  assert.equal(conflictRun.conflictCount, 1);
  assert.equal(conflictRun.appliedCount, 0);
  assert.equal(conflictRun.outcomes[0].status, 'CONFLICT_FLAGGED');
  assert.equal(conflictRun.outcomes[0].reasonCode, 'CONFLICT_PAYLOAD_MISMATCH');
});

test('[V4-OCS-04] Rejects stale offline events exceeding 24h maximum drift window', () => {
  const res = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-02T10:00:01Z',
    strictRejectRawGps: true,
    events: [makeEvent({ capturedAtUtc: '2027-01-01T10:00:00Z' })],
  });

  assert.equal(res.batchAccepted, true);
  assert.equal(res.rejectedCount, 1);
  assert.equal(res.outcomes[0].reasonCode, 'OFFLINE_DRIFT_EXCEEDED');
});

test('[V4-OCS-05] Flags future clock-tamper >5m ahead and rejects Feb 31 / T24:00 timestamps', () => {
  const res = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T10:00:00Z',
    strictRejectRawGps: true,
    events: [
      makeEvent({ clientEventId: 'evt-fut', capturedAtUtc: '2027-01-01T10:05:01Z', sequenceNo: 1 }),
      makeEvent({ clientEventId: 'evt-feb', capturedAtUtc: '2027-02-31T09:00:00Z', sequenceNo: 2 }),
      makeEvent({ clientEventId: 'evt-t24', capturedAtUtc: '2027-01-01T24:00:00Z', sequenceNo: 3 }),
    ],
  });

  assert.equal(res.rejectedCount, 3);
  assert.equal(res.outcomes[0].reasonCode, 'FUTURE_CLOCK_TAMPER');
  assert.equal(res.outcomes[1].reasonCode, 'INVALID_TIMESTAMP');
  assert.equal(res.outcomes[2].reasonCode, 'INVALID_TIMESTAMP');
});

test('[V4-OCS-06] Rejects batches exceeding 200 events or empty batches with QUEUE_CAPACITY_EXCEEDED', () => {
  const oversized = Array.from({ length: MAX_SYNC_BATCH_EVENTS + 1 }, (_, i) =>
    makeEvent({ clientEventId: `evt-bulk-${i + 1}`, sequenceNo: i + 1 })
  );

  const overRes = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T10:00:00Z',
    strictRejectRawGps: true,
    events: oversized,
  });
  assert.equal(overRes.batchAccepted, false);
  assert.equal(overRes.batchErrorCode, 'QUEUE_CAPACITY_EXCEEDED');

  const emptyRes = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T10:00:00Z',
    strictRejectRawGps: true,
    events: [],
  });
  assert.equal(emptyRes.batchAccepted, false);
  assert.equal(emptyRes.batchErrorCode, 'QUEUE_CAPACITY_EXCEEDED');
});

test('[V4-OCS-07] Enforces DPDP coordinate-free summaries via strict reject or raw GPS stripping + boolean checks', () => {
  const withRawGps = makeEvent({
    clientEventId: 'evt-gps-01',
    rawLatitude: 17.4239,
    rawLongitude: 78.4738,
    geofenceZoneTag: '17.4239,78.4738',
  });

  const strictReject = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T10:00:00Z',
    strictRejectRawGps: true,
    events: [withRawGps],
  });
  assert.equal(strictReject.rejectedCount, 1);
  assert.equal(strictReject.outcomes[0].reasonCode, 'RAW_GPS_FORBIDDEN');

  const strippedMode = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T10:00:00Z',
    strictRejectRawGps: false,
    events: [withRawGps],
  });
  assert.equal(strippedMode.appliedCount, 1);
  const serialized = JSON.stringify(strippedMode);
  assert.equal(serialized.includes('17.4239'), false);
  assert.equal(serialized.includes('78.4738'), false);
  assert.equal(strippedMode.outcomes[0].persistedSummary?.gpsStripped, true);
  assert.equal(strippedMode.outcomes[0].persistedSummary?.geofenceZoneTag, 'GPS_STRIPPED_ZONE');

  const badBool = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T10:00:00Z',
    strictRejectRawGps: 'true' as unknown as boolean,
    events: [makeEvent()],
  });
  assert.equal(badBool.batchAccepted, false);
  assert.equal(badBool.batchErrorCode, 'INVALID_CONFIG');
});

test('[V4-OCS-08] Enforces strict monotonic sequenceNo per (workerRef, shiftId)', () => {
  const res = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T12:00:00Z',
    strictRejectRawGps: true,
    events: [
      makeEvent({ clientEventId: 'evt-seq-1', sequenceNo: 2 }),
      makeEvent({ clientEventId: 'evt-seq-2', sequenceNo: 2, eventKind: 'BREAK_START' }),
      makeEvent({ clientEventId: 'evt-seq-3', sequenceNo: 1, eventKind: 'CHECK_OUT' }),
      makeEvent({ clientEventId: 'evt-seq-4', sequenceNo: 3, eventKind: 'CHECK_OUT' }),
    ],
  });

  assert.equal(res.appliedCount, 2);
  assert.equal(res.rejectedCount, 2);
  assert.equal(res.outcomes[1].reasonCode, 'SEQUENCE_REGRESSION');
  assert.equal(res.outcomes[2].reasonCode, 'SEQUENCE_REGRESSION');
  assert.equal(res.outcomes[3].status, 'APPLIED');
});

test('[V4-OCS-09] Rejects Object.prototype keys, SYSTEM/OPERATOR roles, and pipe delimiters in IDs', () => {
  const res = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T10:00:00Z',
    strictRejectRawGps: true,
    events: [
      makeEvent({ clientEventId: 'evt-role-sys', actorRole: 'SYSTEM', sequenceNo: 1 }),
      makeEvent({ clientEventId: 'evt-role-proto', actorRole: 'constructor', sequenceNo: 2 }),
      makeEvent({ clientEventId: 'evt-kind-proto', eventKind: '__proto__', sequenceNo: 3 }),
      makeEvent({ clientEventId: 'evt|pipe', sequenceNo: 4 }),
    ],
  });

  assert.equal(res.rejectedCount, 4);
  assert.equal(res.outcomes[0].reasonCode, 'FORBIDDEN_ROLE');
  assert.equal(res.outcomes[1].reasonCode, 'FORBIDDEN_ROLE');
  assert.equal(res.outcomes[2].reasonCode, 'INVALID_EVENT_KIND');
  assert.equal(res.outcomes[3].reasonCode, 'INVALID_IDENTIFIER');
});

test('[V4-OCS-10] Emits deterministic SHA-256 batchReceiptSha256 across equivalent batch replays', () => {
  const batchA = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T12:00:00Z',
    strictRejectRawGps: true,
    events: [makeEvent({ clientEventId: 'evt-det-1', sequenceNo: 1 })],
  });
  const batchB = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T12:00:00Z',
    strictRejectRawGps: true,
    events: [makeEvent({ clientEventId: 'evt-det-1', sequenceNo: 1 })],
  });
  const batchC = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-hyd-01',
    serverNowUtc: '2027-01-01T12:00:01Z',
    strictRejectRawGps: true,
    events: [makeEvent({ clientEventId: 'evt-det-1', sequenceNo: 1 })],
  });

  assert.match(batchA.batchReceiptSha256, /^[0-9a-f]{64}$/);
  assert.equal(batchA.batchReceiptSha256, batchB.batchReceiptSha256);
  assert.notEqual(batchA.batchReceiptSha256, batchC.batchReceiptSha256);
});

// ---------------------------------------------------------------------------
// Turn 9 audit R-tests: existing-record dedupe must be tenant-scoped
// ---------------------------------------------------------------------------
import { test as rTest } from 'node:test';

function rOfflineEvent(over: Record<string, unknown> = {}): any {
  return {
    clientEventId: 'evt-r-00001', tenantId: 'tenant-A', venueId: 'venue-r-001', shiftId: 'shift-r-001',
    workerRef: 'worker-r-001', actorRole: 'WORKER', eventKind: 'CHECK_IN', sequenceNo: 1,
    capturedAtUtc: '2027-01-01T09:00:00Z', geofenceVerifiedLocally: true, ...over,
  };
}

rTest('[V4-OFF-R1] A record from another tenant with the same clientEventId does not block tenant A event', () => {
  const result = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-A', serverNowUtc: '2027-01-01T09:05:00Z', strictRejectRawGps: true,
    events: [rOfflineEvent()],
    existingRecords: [{
      clientEventId: 'evt-r-00001', tenantId: 'tenant-B', workerRef: 'worker-r-009', shiftId: 'shift-r-009',
      payloadHashSha256: 'f'.repeat(64), sequenceNo: 7,
    }],
  } as never);
  assert.equal(result.outcomes[0].status, 'APPLIED');
  assert.equal(result.conflictCount, 0);
  assert.equal(result.appliedCount, 1);
});

rTest('[V4-OFF-R2] Regression: same-tenant existing record with a different payload still CONFLICT_FLAGGED', () => {
  const result = processOfflineCheckinSyncBatch({
    tenantId: 'tenant-A', serverNowUtc: '2027-01-01T09:05:00Z', strictRejectRawGps: true,
    events: [rOfflineEvent()],
    existingRecords: [{
      clientEventId: 'evt-r-00001', tenantId: 'tenant-A', workerRef: 'worker-r-001', shiftId: 'shift-r-001',
      payloadHashSha256: 'e'.repeat(64), sequenceNo: 1,
    }],
  } as never);
  assert.equal(result.outcomes[0].status, 'CONFLICT_FLAGGED');
});
