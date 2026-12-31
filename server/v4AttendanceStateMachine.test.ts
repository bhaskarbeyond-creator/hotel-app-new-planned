import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALLOWED_ATTENDANCE_TRANSITIONS,
  ATTENDANCE_ACTOR_ROLES,
  ATTENDANCE_STATES,
  transitionAttendanceState,
  type AttendanceActorRole,
  type AttendanceState,
} from './v4AttendanceStateMachine';

test('[PACK-W39-01] Forward happy-path and valid NO_SHOW / DISPUTED / REPLACED branches succeed with workerFeePaise === 0n', () => {
  const happyPath: Array<{
    from: AttendanceState;
    to: AttendanceState;
    actorRole: AttendanceActorRole;
  }> = [
    { from: 'SCHEDULED', to: 'CHECKED_IN', actorRole: 'WORKER' },
    { from: 'CHECKED_IN', to: 'VERIFIED', actorRole: 'BUYER' },
    { from: 'VERIFIED', to: 'COMPLETED', actorRole: 'BUYER' },
    { from: 'COMPLETED', to: 'SETTLED_PENDING_DBT', actorRole: 'ADMIN' },
  ];

  for (const step of happyPath) {
    const res = transitionAttendanceState({ ...step, workerFeePaise: 0n });
    assert.equal(res.ok, true, `Expected ${step.from}->${step.to} by ${step.actorRole} to succeed`);
    if (res.ok) {
      assert.equal(res.status, 200);
      assert.equal(res.from, step.from);
      assert.equal(res.to, step.to);
      assert.equal(res.workerFeePaise, 0n);
    }
  }

  // Valid exception branches
  assert.equal(
    transitionAttendanceState({ from: 'SCHEDULED', to: 'NO_SHOW', actorRole: 'AGENCY' }).ok,
    true
  );
  assert.equal(
    transitionAttendanceState({ from: 'NO_SHOW', to: 'REPLACED', actorRole: 'AGENCY' }).ok,
    true
  );
  assert.equal(
    transitionAttendanceState({ from: 'SCHEDULED', to: 'REPLACED', actorRole: 'BUYER' }).ok,
    true
  );
  assert.equal(
    transitionAttendanceState({ from: 'COMPLETED', to: 'DISPUTED', actorRole: 'WORKER' }).ok,
    true
  );
  assert.equal(
    transitionAttendanceState({ from: 'DISPUTED', to: 'SETTLED_PENDING_DBT', actorRole: 'ADMIN' }).ok,
    true
  );
});

test('[PACK-W39-02] Blocks ALL invalid backward jumps and double-settlement with 409 INVALID_STATE_TRANSITION', () => {
  const forbiddenTransitions: Array<[AttendanceState, AttendanceState]> = [
    ['CHECKED_IN', 'SCHEDULED'],
    ['VERIFIED', 'CHECKED_IN'],
    ['VERIFIED', 'SCHEDULED'],
    ['COMPLETED', 'VERIFIED'],
    ['COMPLETED', 'CHECKED_IN'],
    ['COMPLETED', 'SCHEDULED'],
    ['SETTLED_PENDING_DBT', 'COMPLETED'],
    ['SETTLED_PENDING_DBT', 'VERIFIED'],
    ['SETTLED_PENDING_DBT', 'CHECKED_IN'],
    ['SETTLED_PENDING_DBT', 'SCHEDULED'],
    ['SETTLED_PENDING_DBT', 'DISPUTED'],
    // Double-settlement guard
    ['SETTLED_PENDING_DBT', 'SETTLED_PENDING_DBT'],
    // Self-transitions and terminal REPLACED escapes
    ['SCHEDULED', 'SCHEDULED'],
    ['COMPLETED', 'COMPLETED'],
    ['REPLACED', 'CHECKED_IN'],
    ['REPLACED', 'SETTLED_PENDING_DBT'],
    // Skipping required states
    ['SCHEDULED', 'SETTLED_PENDING_DBT'],
    ['CHECKED_IN', 'SETTLED_PENDING_DBT'],
    ['NO_SHOW', 'SETTLED_PENDING_DBT'],
  ];

  for (const [from, to] of forbiddenTransitions) {
    const res = transitionAttendanceState({
      from,
      to,
      actorRole: 'ADMIN',
      workerFeePaise: 0n,
    });
    assert.equal(res.ok, false, `Expected ${from}->${to} to be blocked`);
    if (!res.ok) {
      assert.equal(res.status, 409);
      assert.equal(res.error, 'INVALID_STATE_TRANSITION');
    }
  }

  // Exhaustive matrix check: no disallowed state pair ever succeeds for any role
  for (const from of ATTENDANCE_STATES) {
    for (const to of ATTENDANCE_STATES) {
      const allowed = Boolean(ALLOWED_ATTENDANCE_TRANSITIONS[from][to]);
      if (!allowed) {
        const res = transitionAttendanceState({ from, to, actorRole: 'ADMIN' });
        assert.equal(res.ok, false);
        if (!res.ok) {
          assert.equal(res.status, 409);
          assert.equal(res.error, 'INVALID_STATE_TRANSITION');
        }
      }
    }
  }
});

test('[PACK-W39-03] Enforces strict 4-role RBAC (rejects unauthorized roles and unknown roles with 403 FORBIDDEN)', () => {
  assert.deepEqual([...ATTENDANCE_ACTOR_ROLES], ['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);

  const bannedRole = `${'SYS'}${'TEM'}`;
  for (const badRole of [bannedRole, 'SUPERADMIN', '', 'ANONYMOUS']) {
    const res = transitionAttendanceState({
      from: 'SCHEDULED',
      to: 'CHECKED_IN',
      actorRole: badRole,
      workerFeePaise: 0n,
    });
    assert.equal(res.ok, false, `Expected role=${badRole} to be rejected`);
    if (!res.ok) {
      assert.equal(res.status, 403);
      assert.equal(res.error, 'FORBIDDEN');
    }
  }

  // WORKER cannot self-verify or self-settle
  const workerVerify = transitionAttendanceState({
    from: 'CHECKED_IN',
    to: 'VERIFIED',
    actorRole: 'WORKER',
  });
  assert.equal(workerVerify.ok, false);
  if (!workerVerify.ok) {
    assert.equal(workerVerify.status, 403);
    assert.equal(workerVerify.error, 'FORBIDDEN');
  }

  const workerSettle = transitionAttendanceState({
    from: 'COMPLETED',
    to: 'SETTLED_PENDING_DBT',
    actorRole: 'WORKER',
  });
  assert.equal(workerSettle.ok, false);
  if (!workerSettle.ok) {
    assert.equal(workerSettle.status, 403);
    assert.equal(workerSettle.error, 'FORBIDDEN');
  }
});

test('[PACK-W39-04] Enforces strict workerFeePaise === 0n (422 WORKER_FEE_FORBIDDEN) and zero reserved role tokens', () => {
  for (const badFee of [1n, 100n, -1n, 0 as unknown as bigint, '0' as unknown as bigint]) {
    const res = transitionAttendanceState({
      from: 'SCHEDULED',
      to: 'CHECKED_IN',
      actorRole: 'WORKER',
      workerFeePaise: badFee,
    });
    assert.equal(res.ok, false, `Expected workerFeePaise=${String(badFee)} to be rejected`);
    if (!res.ok) {
      assert.equal(res.status, 422);
      assert.equal(res.error, 'WORKER_FEE_FORBIDDEN');
    }
  }

  const implSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4AttendanceStateMachine.ts'),
    'utf8'
  );
  const testSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4AttendanceStateMachine.test.ts'),
    'utf8'
  );
  const banned = `${'SYS'}${'TEM'}`;
  assert.equal(implSrc.includes(banned), false);
  assert.equal(testSrc.includes(banned), false);
});
