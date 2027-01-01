/**
 * AtithiOps V4 — Unit Tests for `server/v4SlaEscalationStateMachine.ts`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createSlaTracker,
  DEFAULT_SLA_THRESHOLDS,
  evaluateSlaClock,
  satisfySla,
  transitionSlaState,
} from './v4SlaEscalationStateMachine';

const MIN = 60_000;
const SHIFT_START = Date.UTC(2026, 11, 31, 18, 0, 0); // 18:00 UTC

test('[SLA-SM-01] Module has zero external imports and zero non-deterministic wall-clock/random calls', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'server/v4SlaEscalationStateMachine.ts'),
    'utf8'
  );
  const imports = [
    ...src.matchAll(/^\s*(?:import|export)\b[^;\n]*\bfrom\s+['"]([^'"]+)['"]/gm),
  ].map((m) => m[1]);
  assert.deepEqual(imports, []);
  assert.equal(/\brequire\s*\(/.test(src), false);
  assert.equal(/\bDate\.now\s*\(|\bMath\.random\s*\(|\bsetTimeout\b/.test(src), false);
});

test('[SLA-SM-02] Progresses deterministically PENDING -> WARN_15M -> ESCALATED_L1 -> ESCALATED_L2 -> BREACHED with exact actions', () => {
  let tracker = createSlaTracker({
    shiftId: 'shift-001',
    tenantId: 'tenant-001',
    shiftStartMs: SHIFT_START,
    createdAtMs: SHIFT_START - 60 * MIN,
  });
  assert.equal(tracker.state, 'PENDING');

  // At T-16m -> stays PENDING with zero actions
  const tMinus16 = evaluateSlaClock(tracker, SHIFT_START - 16 * MIN);
  assert.equal(tMinus16.ok, true);
  assert.equal(tMinus16.tracker.state, 'PENDING');
  if (tMinus16.ok) {
    assert.equal(tMinus16.transitioned, false);
    assert.deepEqual(tMinus16.actions, []);
  }
  tracker = tMinus16.tracker;

  // At T-15m -> WARN_15M + NOTIFY_AGENCY
  const warn = evaluateSlaClock(tracker, SHIFT_START - 15 * MIN);
  assert.equal(warn.ok, true);
  assert.equal(warn.tracker.state, 'WARN_15M');
  if (warn.ok) {
    assert.equal(warn.transitioned, true);
    assert.deepEqual(
      warn.actions.map((a) => a.action),
      ['NOTIFY_AGENCY']
    );
    assert.equal(warn.actions[0].severity, 'WARN');
  }
  tracker = warn.tracker;

  // At T+0m -> ESCALATED_L1 + TRIGGER_STANDBY_DISPATCH
  const l1 = evaluateSlaClock(tracker, SHIFT_START);
  assert.equal(l1.ok, true);
  assert.equal(l1.tracker.state, 'ESCALATED_L1');
  if (l1.ok) {
    assert.deepEqual(
      l1.actions.map((a) => a.action),
      ['TRIGGER_STANDBY_DISPATCH']
    );
    assert.equal(l1.actions[0].severity, 'HIGH');
  }
  tracker = l1.tracker;

  // At T+15m -> ESCALATED_L2 + PAGE_ADMIN_COMMAND
  const l2 = evaluateSlaClock(tracker, SHIFT_START + 15 * MIN);
  assert.equal(l2.ok, true);
  assert.equal(l2.tracker.state, 'ESCALATED_L2');
  if (l2.ok) {
    assert.deepEqual(
      l2.actions.map((a) => a.action),
      ['PAGE_ADMIN_COMMAND']
    );
  }
  tracker = l2.tracker;

  // At T+30m -> BREACHED (terminal) + CRITICAL PAGE_ADMIN_COMMAND
  const breached = evaluateSlaClock(tracker, SHIFT_START + 30 * MIN);
  assert.equal(breached.ok, true);
  assert.equal(breached.tracker.state, 'BREACHED');
  assert.equal(breached.tracker.breachedAtMs, SHIFT_START + 30 * MIN);
  if (breached.ok) {
    assert.deepEqual(
      breached.actions.map((a) => a.action),
      ['PAGE_ADMIN_COMMAND']
    );
    assert.equal(breached.actions[0].severity, 'CRITICAL');
  }
});

test('[SLA-SM-03] Enforces strict terminal state immutability on BREACHED and SATISFIED', () => {
  const base = createSlaTracker({
    shiftId: 'shift-002',
    tenantId: 'tenant-001',
    shiftStartMs: SHIFT_START,
    createdAtMs: SHIFT_START - 30 * MIN,
  });

  // Reach SATISFIED from WARN_15M
  const warned = evaluateSlaClock(base, SHIFT_START - 15 * MIN);
  assert.equal(warned.ok, true);
  const sat = satisfySla(warned.tracker, SHIFT_START - 10 * MIN);
  assert.equal(sat.ok, true);
  assert.equal(sat.tracker.state, 'SATISFIED');
  assert.equal(sat.tracker.satisfiedAtMs, SHIFT_START - 10 * MIN);

  // SATISFIED cannot transition via evaluateSlaClock, transitionSlaState, or satisfySla
  const postSatClock = evaluateSlaClock(sat.tracker, SHIFT_START + 60 * MIN);
  assert.equal(postSatClock.ok, false);
  if (!postSatClock.ok) assert.equal(postSatClock.code, 'TERMINAL_STATE_IMMUTABLE');
  assert.equal(postSatClock.tracker.state, 'SATISFIED');

  const postSatManual = transitionSlaState(sat.tracker, 'BREACHED', SHIFT_START + 60 * MIN);
  assert.equal(postSatManual.ok, false);
  if (!postSatManual.ok) assert.equal(postSatManual.code, 'TERMINAL_STATE_IMMUTABLE');

  // Reach BREACHED and verify immutability
  const breached = evaluateSlaClock(base, SHIFT_START + 35 * MIN);
  assert.equal(breached.ok, true);
  assert.equal(breached.tracker.state, 'BREACHED');

  const retrySatisfy = satisfySla(breached.tracker, SHIFT_START + 36 * MIN);
  assert.equal(retrySatisfy.ok, false);
  if (!retrySatisfy.ok) assert.equal(retrySatisfy.code, 'TERMINAL_STATE_IMMUTABLE');
  assert.equal(retrySatisfy.tracker.state, 'BREACHED');

  const retryEval = evaluateSlaClock(breached.tracker, SHIFT_START + 40 * MIN);
  assert.equal(retryEval.ok, false);
  if (!retryEval.ok) assert.equal(retryEval.code, 'TERMINAL_STATE_IMMUTABLE');
});

test('[SLA-SM-04] Rejects backward clock jumps (monotonic timestamp enforcement)', () => {
  const tracker = createSlaTracker({
    shiftId: 'shift-003',
    tenantId: 'tenant-001',
    shiftStartMs: SHIFT_START,
    createdAtMs: SHIFT_START - 20 * MIN,
  });

  const step1 = evaluateSlaClock(tracker, SHIFT_START - 10 * MIN);
  assert.equal(step1.ok, true);
  assert.equal(step1.tracker.state, 'WARN_15M');

  // Backward jump in evaluateSlaClock fails closed
  const backEval = evaluateSlaClock(step1.tracker, SHIFT_START - 12 * MIN);
  assert.equal(backEval.ok, false);
  if (!backEval.ok) assert.equal(backEval.code, 'CLOCK_REGRESSION');
  assert.equal(backEval.tracker.lastEvaluatedAtMs, SHIFT_START - 10 * MIN);

  // Backward jump in satisfySla fails closed
  const backSat = satisfySla(step1.tracker, SHIFT_START - 11 * MIN);
  assert.equal(backSat.ok, false);
  if (!backSat.ok) assert.equal(backSat.code, 'CLOCK_REGRESSION');

  // Backward jump in manual transitionSlaState fails closed
  const backManual = transitionSlaState(step1.tracker, 'ESCALATED_L1', SHIFT_START - 15 * MIN);
  assert.equal(backManual.ok, false);
  if (!backManual.ok) assert.equal(backManual.code, 'CLOCK_REGRESSION');

  // Invalid negative/NaN timestamps fail closed
  const nanRes = evaluateSlaClock(step1.tracker, Number.NaN);
  assert.equal(nanRes.ok, false);
  if (!nanRes.ok) assert.equal(nanRes.code, 'INVALID_TIMESTAMP');
});

test('[SLA-SM-05] Multi-threshold clock advance emits all skipped actions sequentially in order', () => {
  const tracker = createSlaTracker({
    shiftId: 'shift-004',
    tenantId: 'tenant-001',
    shiftStartMs: SHIFT_START,
    createdAtMs: SHIFT_START - 30 * MIN,
  });

  // Single tick jumps directly past WARN_15M and ESCALATED_L1 into ESCALATED_L2
  const res = evaluateSlaClock(tracker, SHIFT_START + 20 * MIN);
  assert.equal(res.ok, true);
  assert.equal(res.tracker.state, 'ESCALATED_L2');
  if (res.ok) {
    assert.deepEqual(
      res.actions.map((a) => `${a.fromState}->${a.toState}:${a.action}`),
      [
        'PENDING->WARN_15M:NOTIFY_AGENCY',
        'WARN_15M->ESCALATED_L1:TRIGGER_STANDBY_DISPATCH',
        'ESCALATED_L1->ESCALATED_L2:PAGE_ADMIN_COMMAND',
      ]
    );
    assert.equal(res.actions[0].triggeredAtMs, SHIFT_START - 15 * MIN);
    assert.equal(res.actions[1].triggeredAtMs, SHIFT_START);
    assert.equal(res.actions[2].triggeredAtMs, SHIFT_START + 15 * MIN);
  }
});

test('[SLA-SM-06] Repeated evaluations at the same stage are idempotent and do not duplicate actions', () => {
  const tracker = createSlaTracker({
    shiftId: 'shift-005',
    tenantId: 'tenant-001',
    shiftStartMs: SHIFT_START,
    createdAtMs: SHIFT_START - 20 * MIN,
  });

  const first = evaluateSlaClock(tracker, SHIFT_START - 15 * MIN);
  assert.equal(first.ok, true);
  assert.equal(first.tracker.state, 'WARN_15M');
  if (first.ok) assert.equal(first.actions.length, 1);

  const sameTime = evaluateSlaClock(first.tracker, SHIFT_START - 15 * MIN);
  assert.equal(sameTime.ok, true);
  assert.equal(sameTime.tracker.state, 'WARN_15M');
  if (sameTime.ok) {
    assert.equal(sameTime.transitioned, false);
    assert.deepEqual(sameTime.actions, []);
  }

  const sameStageLater = evaluateSlaClock(sameTime.tracker, SHIFT_START - 5 * MIN);
  assert.equal(sameStageLater.ok, true);
  assert.equal(sameStageLater.tracker.state, 'WARN_15M');
  if (sameStageLater.ok) {
    assert.equal(sameStageLater.transitioned, false);
    assert.deepEqual(sameStageLater.actions, []);
  }
});

test('[SLA-SM-07] Rejects illegal backward or skipped manual transitions via transitionSlaState', () => {
  const base = createSlaTracker({
    shiftId: 'shift-006',
    tenantId: 'tenant-001',
    shiftStartMs: SHIFT_START,
    createdAtMs: SHIFT_START - 30 * MIN,
  });

  // Skipping WARN_15M directly to ESCALATED_L2 via manual transition fails
  const skip = transitionSlaState(base, 'ESCALATED_L2', SHIFT_START);
  assert.equal(skip.ok, false);
  if (!skip.ok) assert.equal(skip.code, 'INVALID_STATE_TRANSITION');

  // Step forward cleanly to ESCALATED_L1 then attempt backward move to WARN_15M
  const w = transitionSlaState(base, 'WARN_15M', SHIFT_START - 15 * MIN);
  assert.equal(w.ok, true);
  const l1 = transitionSlaState(w.tracker, 'ESCALATED_L1', SHIFT_START);
  assert.equal(l1.ok, true);
  const back = transitionSlaState(l1.tracker, 'WARN_15M', SHIFT_START + MIN);
  assert.equal(back.ok, false);
  if (!back.ok) assert.equal(back.code, 'INVALID_STATE_TRANSITION');

  // Transitioning from ESCALATED_L2 to SATISFIED works and emits zero escalation actions
  const l2 = transitionSlaState(l1.tracker, 'ESCALATED_L2', SHIFT_START + 15 * MIN);
  assert.equal(l2.ok, true);
  const sat = satisfySla(l2.tracker, SHIFT_START + 20 * MIN);
  assert.equal(sat.ok, true);
  assert.equal(sat.tracker.state, 'SATISFIED');
  if (sat.ok) assert.deepEqual(sat.actions, []);
});

test('[SLA-SM-08] Validates threshold ordering and guarantees pure immutability of input tracker', () => {
  const tracker = createSlaTracker({
    shiftId: 'shift-007',
    tenantId: 'tenant-001',
    shiftStartMs: SHIFT_START,
    createdAtMs: SHIFT_START - 30 * MIN,
  });
  const snapshotBefore = JSON.stringify(tracker);

  // Non-ascending thresholds rejected
  const badThresholds = evaluateSlaClock(tracker, SHIFT_START, {
    ...DEFAULT_SLA_THRESHOLDS,
    escalatedL1OffsetMs: 10 * MIN,
    escalatedL2OffsetMs: 5 * MIN,
  });
  assert.equal(badThresholds.ok, false);
  if (!badThresholds.ok) assert.equal(badThresholds.code, 'INVALID_THRESHOLDS');

  const okEval = evaluateSlaClock(tracker, SHIFT_START + 16 * MIN);
  assert.equal(okEval.ok, true);
  // Original tracker object remained completely unmutated
  assert.equal(JSON.stringify(tracker), snapshotBefore);
});
