import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  AttendanceDisputeError,
  transitionAttendanceDispute,
  type AttendanceDisputeTransitionInput,
} from './v4AttendanceDisputeWorkflow';

const SAMPLE_EVIDENCE_HASH = crypto
  .createHash('sha256')
  .update('gps_gate_punch_log_01', 'utf8')
  .digest('hex');

function baseTransition(
  overrides: Partial<AttendanceDisputeTransitionInput> = {}
): AttendanceDisputeTransitionInput {
  return {
    disputeId: 'disp_vizag_001',
    shiftId: 'shf_novotel_101',
    workerRefId: 'wrk_8812',
    currentState: 'EVIDENCE_SUBMITTED',
    targetState: 'RESOLVED_PAID',
    shiftEndUtcIso: '2027-07-01T12:00:00.000Z',
    filedAtUtcIso: '2027-07-02T10:00:00.000Z', // 22h after shift end (within 48h)
    transitionedAtUtcIso: '2027-07-02T14:00:00.000Z',
    claimedMinutes: 480, // 8h
    proposedApprovedMinutes: 480, // full pay upheld
    hourlyRatePaise: 20_000n, // ₹200.00/hr -> ₹1,600.00 shift
    workerFeePaise: 0n,
    evidenceSha256: SAMPLE_EVIDENCE_HASH,
    makerRole: 'AGENCY',
    makerUserId: 'agn_maker_01',
    checkerRole: 'ADMIN',
    checkerUserId: 'adm_checker_02',
    checkerMfaVerified: true,
    ...overrides,
  };
}

test('1. Valid dispute resolution computes exact BigInt paise and preserves ₹0 worker fee', () => {
  const res = transitionAttendanceDispute(baseTransition());
  assert.equal(res.previousState, 'EVIDENCE_SUBMITTED');
  assert.equal(res.nextState, 'RESOLVED_PAID');
  assert.equal(res.lateFilingSlaBreached, false);
  assert.equal(res.claimedPayoutPaise, 160_000n);
  assert.equal(res.approvedPayoutPaise, 160_000n);
  assert.equal(res.payoutDeltaPaise, 0n);
  assert.equal(res.workerFeePaise, 0n);
  assert.equal(res.walletCustodyHeld, false);
});

test('2. Filing >48h after shift end sets lateFilingSlaBreached and FILING_SLA_48H_EXCEEDED warning', () => {
  const res = transitionAttendanceDispute(
    baseTransition({
      filedAtUtcIso: '2027-07-03T13:00:00.000Z', // 49h later
      transitionedAtUtcIso: '2027-07-03T15:00:00.000Z',
    })
  );
  assert.equal(res.lateFilingSlaBreached, true);
  assert.deepEqual(res.warningFlags, ['FILING_SLA_48H_EXCEEDED']);
});

test('3. Unilateral BUYER wage cut or missing evidence hash fails closed', () => {
  assert.throws(
    () =>
      transitionAttendanceDispute(
        baseTransition({
          proposedApprovedMinutes: 420, // -1h wage cut
          evidenceSha256: null,
        })
      ),
    (err) =>
      err instanceof AttendanceDisputeError &&
      err.code === 'EVIDENCE_HASH_REQUIRED'
  );

  assert.throws(
    () =>
      transitionAttendanceDispute(
        baseTransition({
          proposedApprovedMinutes: 420,
          makerRole: 'BUYER',
          makerUserId: 'buy_01',
          checkerRole: 'BUYER',
          checkerUserId: 'buy_02',
        })
      ),
    (err) =>
      err instanceof AttendanceDisputeError &&
      err.code === 'UNILATERAL_BUYER_CUT_BLOCKED'
  );
});

test('4. Case-variant maker === checker fails closed with MAKER_CHECKER_VIOLATION', () => {
  assert.throws(
    () =>
      transitionAttendanceDispute(
        baseTransition({
          makerRole: 'ADMIN',
          makerUserId: 'Admin_User_09',
          checkerRole: 'ADMIN',
          checkerUserId: 'admin_user_09',
        })
      ),
    (err) =>
      err instanceof AttendanceDisputeError &&
      err.code === 'MAKER_CHECKER_VIOLATION'
  );
});

test('5. >2h (>120 min) adjustment without ADMIN role + verified MFA fails closed', () => {
  assert.throws(
    () =>
      transitionAttendanceDispute(
        baseTransition({
          proposedApprovedMinutes: 300, // -180 min (-3h > 2h)
          checkerRole: 'AGENCY',
          checkerMfaVerified: true,
        })
      ),
    (err) =>
      err instanceof AttendanceDisputeError &&
      err.code === 'ADMIN_MFA_REQUIRED_FOR_GT_2H'
  );

  assert.throws(
    () =>
      transitionAttendanceDispute(
        baseTransition({
          proposedApprovedMinutes: 300, // -180 min
          checkerRole: 'ADMIN',
          checkerMfaVerified: false,
        })
      ),
    (err) =>
      err instanceof AttendanceDisputeError &&
      err.code === 'ADMIN_MFA_REQUIRED_FOR_GT_2H'
  );
});

test('6. Negative approved minutes or non-zero workerFeePaise rejects fail-closed', () => {
  assert.throws(
    () =>
      transitionAttendanceDispute(
        baseTransition({
          proposedApprovedMinutes: -30,
        })
      ),
    (err) =>
      err instanceof AttendanceDisputeError &&
      err.code === 'NEGATIVE_PAYOUT_PROHIBITED'
  );

  assert.throws(
    () =>
      transitionAttendanceDispute(
        baseTransition({
          workerFeePaise: 100n,
        })
      ),
    (err) =>
      err instanceof AttendanceDisputeError &&
      err.code === 'WORKER_FEE_PROHIBITED'
  );
});

test('7. Invalid state transition (skipping stages or mutating terminal state) fails closed', () => {
  assert.throws(
    () =>
      transitionAttendanceDispute(
        baseTransition({
          currentState: 'OPEN',
          targetState: 'RESOLVED_PAID',
        })
      ),
    (err) =>
      err instanceof AttendanceDisputeError &&
      err.code === 'INVALID_STATE_TRANSITION'
  );

  assert.throws(
    () =>
      transitionAttendanceDispute(
        baseTransition({
          currentState: 'RESOLVED_UPHELD',
          targetState: 'AGENCY_REVIEW',
        })
      ),
    (err) =>
      err instanceof AttendanceDisputeError &&
      err.code === 'INVALID_STATE_TRANSITION'
  );
});

test('8. Prototype-key safety handles __proto__/constructor metadata and rejects inherited transition state', () => {
  const safeMeta = JSON.parse(
    '{"__proto__":"supervisor_geo_ok","constructor":"gate_turnstile"}'
  ) as Record<string, string>;

  const res = transitionAttendanceDispute(
    baseTransition({ metadata: safeMeta })
  );
  assert.equal(res.nextState, 'RESOLVED_PAID');
  assert.equal(res.metadataCount, 2);

  const inheritedInput = Object.create(baseTransition());
  assert.throws(
    () => transitionAttendanceDispute(inheritedInput),
    (err) =>
      err instanceof AttendanceDisputeError &&
      err.code === 'INVALID_STATE_TRANSITION'
  );
});

test('9. Invalid ISO dates (Feb 31 / T24:00), string-booleans, and pipe IDs fail closed', () => {
  assert.throws(
    () =>
      transitionAttendanceDispute(
        baseTransition({
          filedAtUtcIso: '2027-02-31T10:00:00.000Z',
        })
      ),
    (err) =>
      err instanceof AttendanceDisputeError && err.code === 'INVALID_TIMESTAMP'
  );

  assert.throws(
    () =>
      transitionAttendanceDispute(
        baseTransition({
          transitionedAtUtcIso: '2027-07-02T24:00:00.000Z',
        })
      ),
    (err) =>
      err instanceof AttendanceDisputeError && err.code === 'INVALID_TIMESTAMP'
  );

  assert.throws(
    () =>
      transitionAttendanceDispute(
        baseTransition({
          checkerMfaVerified: 'true' as unknown as boolean,
        })
      ),
    (err) =>
      err instanceof AttendanceDisputeError &&
      err.code === 'INVALID_BOOLEAN_FLAG'
  );

  assert.throws(
    () =>
      transitionAttendanceDispute(
        baseTransition({
          disputeId: 'disp|tampered',
        })
      ),
    (err) =>
      err instanceof AttendanceDisputeError && err.code === 'INVALID_IDENTIFIER'
  );
});

test('10. Deterministic SHA-256 dispute receipt hash matches identical calls and changes on edit', () => {
  const r1 = transitionAttendanceDispute(baseTransition());
  const r2 = transitionAttendanceDispute(baseTransition());
  const r3 = transitionAttendanceDispute(
    baseTransition({ proposedApprovedMinutes: 450 })
  );

  assert.match(r1.disputeReceiptSha256, /^[0-9a-f]{64}$/);
  assert.equal(r1.disputeReceiptSha256, r2.disputeReceiptSha256);
  assert.notEqual(r1.disputeReceiptSha256, r3.disputeReceiptSha256);
});

// ---------------------------------------------------------------------------
// Turn 9 audit R-tests
// ---------------------------------------------------------------------------
import { test as rTest } from 'node:test';

const R_HASH = 'b'.repeat(64);
function rDisputeInput(over: Record<string, unknown> = {}): any {
  return {
    disputeId: 'dispute-r-1', shiftId: 'shift-r-1', workerRefId: 'worker-r-1',
    currentState: 'OPEN', targetState: 'AGENCY_REVIEW',
    makerRole: 'AGENCY', checkerRole: 'BUYER', makerUserId: 'user-maker-1', checkerUserId: 'user-checker-1',
    checkerMfaVerified: false,
    shiftEndUtcIso: '2027-01-01T10:00:00Z', filedAtUtcIso: '2027-01-01T11:00:00Z', transitionedAtUtcIso: '2027-01-01T12:00:00Z',
    claimedMinutes: 240, proposedApprovedMinutes: 240, hourlyRatePaise: 10000n, evidenceSha256: R_HASH,
    ...over,
  };
}

rTest('[V4-DSP-R1] Maker-checker compares NFKC identities: a fullwidth homoglyph checker cannot bypass MAKER_CHECKER_VIOLATION', () => {
  const input = rDisputeInput({
    currentState: 'EVIDENCE_SUBMITTED', targetState: 'RESOLVED_PAID',
    checkerRole: 'AGENCY', makerUserId: 'user-maker-1', checkerUserId: '\uFF55\uFF53\uFF45\uFF52-maker-1',
    proposedApprovedMinutes: 180,
  });
  assert.throws(() => transitionAttendanceDispute(input), (err: any) => err.code === 'MAKER_CHECKER_VIOLATION');
});

rTest('[V4-DSP-R2] Metadata containing receipt delimiters (comma or equals) is rejected, so two metadata maps cannot share a receipt digest', () => {
  assert.throws(
    () => transitionAttendanceDispute(rDisputeInput({ metadata: { x: '1,y=2' } })),
    (err: any) => err.code === 'INVALID_IDENTIFIER'
  );
});

rTest('[V4-DSP-R3] Wage reduction with a BUYER checker (non-BUYER maker) is blocked: AGENCY or ADMIN review is required', () => {
  const input = rDisputeInput({
    currentState: 'EVIDENCE_SUBMITTED', targetState: 'RESOLVED_PAID',
    makerRole: 'AGENCY', checkerRole: 'BUYER', proposedApprovedMinutes: 180,
  });
  assert.throws(() => transitionAttendanceDispute(input), (err: any) => err.code === 'UNILATERAL_BUYER_CUT_BLOCKED');
});

rTest('[V4-DSP-R4] Regression: AGENCY checker on an evidenced wage reduction is still ALLOWED', () => {
  const input = rDisputeInput({
    currentState: 'EVIDENCE_SUBMITTED', targetState: 'RESOLVED_PAID',
    makerRole: 'BUYER', checkerRole: 'AGENCY', proposedApprovedMinutes: 180,
  });
  const result = transitionAttendanceDispute(input);
  assert.equal(result.payoutDeltaPaise < 0n, true);
});
