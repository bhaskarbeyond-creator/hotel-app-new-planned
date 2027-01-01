import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  STANDBY_ALLOWED_ROLES,
  StandbyCascadeError,
  planStandbyAutoCascade,
  type CascadePlanInput,
  type StandbyCandidateInput,
} from './v4StandbyAutoCascadeEngine';

const TENANT = 'a1000000-0000-4000-8000-000000000001';
const BOOKING = 'b1000000-0000-4000-8000-000000000001';
const SHIFT = 'c1000000-0000-4000-8000-000000000001';
const VACATED = 'd1000000-0000-4000-8000-000000000099';
const AGENCY_OK = 'e1000000-0000-4000-8000-000000000001';
const NOW = Date.UTC(2026, 11, 20, 10, 0, 0);
const SHIFT_START = NOW + 2 * 3_600_000;
const SHIFT_END = SHIFT_START + 6 * 3_600_000;

function makeCandidate(
  idx: number,
  overrides: Partial<StandbyCandidateInput> = {}
): StandbyCandidateInput {
  return {
    workerId: `d1000000-0000-4000-8000-00000000000${idx}`,
    workerRole: 'WORKER',
    agencyId: AGENCY_OK,
    agencyComplianceValid: true,
    agencyComplianceExpiresAtMs: NOW + 10 * 86_400_000,
    isVerified: true,
    tierPriority: 1,
    sameZone: true,
    reliabilityScoreBps: 9000,
    distanceMeters: 2000,
    ...overrides,
  };
}

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object') {
    Object.freeze(obj);
    for (const val of Object.values(obj as Record<string, unknown>)) {
      deepFreeze(val);
    }
  }
  return obj;
}

describe('AtithiOps V4 — Standby Auto-Cascade Engine', () => {
  it('1. emits deterministically priority-ordered DISPATCH_OFFER actions with BigInt paise precision', () => {
    const c1 = makeCandidate(1, { tierPriority: 2, reliabilityScoreBps: 9900 });
    const c2 = makeCandidate(2, { tierPriority: 1, sameZone: false, reliabilityScoreBps: 9500 });
    const c3 = makeCandidate(3, { tierPriority: 1, sameZone: true, reliabilityScoreBps: 9100, distanceMeters: 1500 });
    const c4 = makeCandidate(4, { tierPriority: 1, sameZone: true, reliabilityScoreBps: 9400, distanceMeters: 3000 });

    const plan = planStandbyAutoCascade({
      tenantId: TENANT,
      bookingId: BOOKING,
      shiftId: SHIFT,
      vacatedWorkerId: VACATED,
      triggerReason: 'WORKER_CANCELLED',
      actorRole: 'AGENCY',
      shiftStartMs: SHIFT_START,
      shiftEndMs: SHIFT_END,
      nowMs: NOW,
      offeredRatePaise: '9007199254740993',
      waveNumber: 1,
      maxOffersPerWave: 3,
      candidates: [c1, c2, c3, c4],
    });

    assert.equal(plan.ok, true);
    assert.equal(plan.status, 'OFFERS_EMITTED');
    assert.equal(plan.actions.length, 3);
    assert.deepEqual(
      plan.actions.map((a) => a.workerId),
      [c4.workerId, c3.workerId, c2.workerId]
    );
    assert.equal(plan.actions[0].offerRank, 1);
    assert.equal(plan.actions[0].offeredRatePaise, '9007199254740993');
    assert.equal(plan.actions[0].targetRole, 'WORKER');
  });

  it('2. guarantees zero mutation of caller-provided frozen input objects and candidate arrays', () => {
    const input: CascadePlanInput = deepFreeze({
      tenantId: TENANT,
      bookingId: BOOKING,
      shiftId: SHIFT,
      vacatedWorkerId: VACATED,
      triggerReason: 'MISSED_CHECK_IN',
      actorRole: 'BUYER',
      shiftStartMs: SHIFT_START,
      shiftEndMs: SHIFT_END,
      nowMs: NOW,
      offeredRatePaise: 185000n,
      waveNumber: 1,
      candidates: [makeCandidate(5), makeCandidate(2), makeCandidate(1)],
    });

    const res = planStandbyAutoCascade(input);
    assert.equal(res.actions.length, 3);
    assert.equal(res.actions[0].offeredRatePaise, '185000');
  });

  it('3. enforces strict 4-role enum (ADMIN|BUYER|AGENCY|WORKER) and fails closed on SYSTEM or OPERATOR', () => {
    assert.deepEqual([...STANDBY_ALLOWED_ROLES], ['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);

    for (const badRole of ['SYSTEM', 'OPERATOR', '']) {
      assert.throws(
        () =>
          planStandbyAutoCascade({
            tenantId: TENANT,
            bookingId: BOOKING,
            shiftId: SHIFT,
            vacatedWorkerId: VACATED,
            triggerReason: 'WORKER_CANCELLED',
            actorRole: badRole,
            shiftStartMs: SHIFT_START,
            shiftEndMs: SHIFT_END,
            nowMs: NOW,
            offeredRatePaise: '150000',
            waveNumber: 1,
            candidates: [makeCandidate(1)],
          }),
        (err: unknown) => err instanceof StandbyCascadeError && err.code === 'INVALID_ROLE'
      );
    }

    assert.throws(
      () =>
        planStandbyAutoCascade({
          tenantId: TENANT,
          bookingId: BOOKING,
          shiftId: SHIFT,
          vacatedWorkerId: VACATED,
          triggerReason: 'WORKER_CANCELLED',
          actorRole: 'ADMIN',
          shiftStartMs: SHIFT_START,
          shiftEndMs: SHIFT_END,
          nowMs: NOW,
          offeredRatePaise: '150000',
          waveNumber: 1,
          candidates: [makeCandidate(1, { workerRole: 'SYSTEM' })],
        }),
      (err: unknown) => err instanceof StandbyCascadeError && err.code === 'INVALID_ROLE'
    );
  });

  it('4. filters out expired agency compliance, unverified, vacated, and previously offered workers', () => {
    const expiredFlag = makeCandidate(1, { agencyComplianceValid: false });
    const expiredDate = makeCandidate(2, { agencyComplianceExpiresAtMs: NOW - 1 });
    const unverified = makeCandidate(3, { isVerified: false });
    const vacated = makeCandidate(4, { workerId: VACATED });
    const priorOffer = makeCandidate(5);
    const eligible = makeCandidate(6);

    const res = planStandbyAutoCascade({
      tenantId: TENANT,
      bookingId: BOOKING,
      shiftId: SHIFT,
      vacatedWorkerId: VACATED,
      triggerReason: 'WORKER_CANCELLED',
      actorRole: 'AGENCY',
      shiftStartMs: SHIFT_START,
      shiftEndMs: SHIFT_END,
      nowMs: NOW,
      offeredRatePaise: '120000',
      waveNumber: 2,
      alreadyOfferedWorkerIds: [priorOffer.workerId],
      candidates: [expiredFlag, expiredDate, unverified, vacated, priorOffer, eligible],
    });

    assert.deepEqual(res.actions.map((a) => a.workerId), [eligible.workerId]);
    assert.deepEqual(
      res.rejectedCandidates.map((r) => r.reasonCode),
      ['COMPLIANCE_EXPIRED', 'COMPLIANCE_EXPIRED', 'UNVERIFIED_WORKER', 'VACATED_WORKER', 'ALREADY_OFFERED']
    );
  });

  it('5. filters out overlapping shifts, <8h rest gaps, >48h weekly cap, and >6 consecutive IST days', () => {
    const overlapping = makeCandidate(1, {
      existingShifts: [{ shiftId: 's1', startMs: SHIFT_START + 1000, endMs: SHIFT_END + 1000 }],
    });
    const lowRest = makeCandidate(2, {
      existingShifts: [{ shiftId: 's2', startMs: SHIFT_START - 10 * 3_600_000, endMs: SHIFT_START - 4 * 3_600_000 }],
    });
    const weeklyCap = makeCandidate(3, {
      existingShifts: [
        { shiftId: 's3a', startMs: SHIFT_START - 5 * 86_400_000, endMs: SHIFT_START - 5 * 86_400_000 + 16 * 3_600_000 },
        { shiftId: 's3b', startMs: SHIFT_START - 3 * 86_400_000, endMs: SHIFT_START - 3 * 86_400_000 + 16 * 3_600_000 },
        { shiftId: 's3c', startMs: SHIFT_START - 1 * 86_400_000, endMs: SHIFT_START - 1 * 86_400_000 + 12 * 3_600_000 },
      ],
    });
    const streak7 = makeCandidate(4, {
      existingShifts: [1, 2, 3, 4, 5, 6].map((d) => ({
        shiftId: `d-${d}`,
        startMs: SHIFT_START - d * 86_400_000,
        endMs: SHIFT_START - d * 86_400_000 + 4 * 3_600_000,
      })),
    });
    const rested = makeCandidate(5, {
      existingShifts: [{ shiftId: 's5', startMs: SHIFT_START - 20 * 3_600_000, endMs: SHIFT_START - 12 * 3_600_000 }],
    });

    const res = planStandbyAutoCascade({
      tenantId: TENANT,
      bookingId: BOOKING,
      shiftId: SHIFT,
      vacatedWorkerId: VACATED,
      triggerReason: 'MISSED_CHECK_IN',
      actorRole: 'AGENCY',
      shiftStartMs: SHIFT_START,
      shiftEndMs: SHIFT_END,
      nowMs: NOW,
      offeredRatePaise: '160000',
      waveNumber: 1,
      candidates: [overlapping, lowRest, weeklyCap, streak7, rested],
    });

    assert.deepEqual(res.actions.map((a) => a.workerId), [rested.workerId]);
    assert.deepEqual(
      res.rejectedCandidates.map((r) => r.reasonCode),
      ['SHIFT_OVERLAP', 'FATIGUE_CAP', 'FATIGUE_CAP', 'FATIGUE_CAP']
    );
  });

  it('6. enforces max offer wave TTL, expired waves, and maxWaves exhaustion cleanly', () => {
    assert.throws(
      () =>
        planStandbyAutoCascade({
          tenantId: TENANT,
          bookingId: BOOKING,
          shiftId: SHIFT,
          vacatedWorkerId: VACATED,
          triggerReason: 'WORKER_CANCELLED',
          actorRole: 'AGENCY',
          shiftStartMs: SHIFT_START,
          shiftEndMs: SHIFT_END,
          nowMs: NOW,
          offeredRatePaise: '120000',
          waveNumber: 1,
          waveTtlMs: 3_600_000,
          candidates: [makeCandidate(1)],
        }),
      (err: unknown) => err instanceof StandbyCascadeError && err.code === 'INVALID_WAVE_TTL'
    );

    assert.throws(
      () =>
        planStandbyAutoCascade({
          tenantId: TENANT,
          bookingId: BOOKING,
          shiftId: SHIFT,
          vacatedWorkerId: VACATED,
          triggerReason: 'WORKER_CANCELLED',
          actorRole: 'AGENCY',
          shiftStartMs: SHIFT_START,
          shiftEndMs: SHIFT_END,
          nowMs: NOW + 400_000,
          waveStartedAtMs: NOW,
          waveTtlMs: 300_000,
          offeredRatePaise: '120000',
          waveNumber: 1,
          candidates: [makeCandidate(1)],
        }),
      (err: unknown) => err instanceof StandbyCascadeError && err.code === 'WAVE_TTL_EXPIRED'
    );

    const exhausted = planStandbyAutoCascade({
      tenantId: TENANT,
      bookingId: BOOKING,
      shiftId: SHIFT,
      vacatedWorkerId: VACATED,
      triggerReason: 'WORKER_CANCELLED',
      actorRole: 'ADMIN',
      shiftStartMs: SHIFT_START,
      shiftEndMs: SHIFT_END,
      nowMs: NOW,
      offeredRatePaise: '120000',
      waveNumber: 4,
      maxWaves: 3,
      candidates: [makeCandidate(1)],
    });
    assert.equal(exhausted.ok, false);
    assert.equal(exhausted.status, 'WAVE_EXHAUSTED');
    assert.equal(exhausted.actions.length, 0);
  });

  it('7. returns ESCALATE_MANUAL_FILL on empty eligible pool, deduplicates candidates, and forbids Number() on money & external imports', () => {
    const dup = makeCandidate(1);
    const res = planStandbyAutoCascade({
      tenantId: TENANT,
      bookingId: BOOKING,
      shiftId: SHIFT,
      vacatedWorkerId: VACATED,
      triggerReason: 'WORKER_CANCELLED',
      actorRole: 'BUYER',
      shiftStartMs: SHIFT_START,
      shiftEndMs: SHIFT_END,
      nowMs: NOW,
      offeredRatePaise: '100000',
      waveNumber: 1,
      candidates: [
        makeCandidate(1, { isVerified: false }),
        dup,
      ],
    });
    assert.equal(res.status, 'ESCALATE_MANUAL_FILL');
    assert.equal(res.actions.length, 0);
    assert.equal(res.rejectedCandidates[1].reasonCode, 'DUPLICATE_WORKER');

    const src = fs
      .readFileSync(path.join(process.cwd(), 'server', 'v4StandbyAutoCascadeEngine.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert.equal(/\bimport\b|\brequire\s*\(/.test(src), false);
    assert.equal(/\bNumber\s*\(/.test(src), false);
  });
});
