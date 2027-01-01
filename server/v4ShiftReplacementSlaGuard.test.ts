import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ShiftSlaGuardError,
  classifyEscalationTier,
  evaluateShiftReplacementSla,
  verifyShiftSlaReceiptHash,
  type ShiftSlaReceipt,
} from './v4ShiftReplacementSlaGuard';

const BASE_SHIFT_START = '2027-01-15T18:00:00.000Z';

test('1. Classifies escalation tier boundaries accurately (T-120m, T-60m, T-15m, post-start)', () => {
  assert.equal(classifyEscalationTier(121), 'EARLY_NOTICE');
  assert.equal(classifyEscalationTier(120), 'T_MINUS_120M');
  assert.equal(classifyEscalationTier(61), 'T_MINUS_120M');
  assert.equal(classifyEscalationTier(60), 'T_MINUS_60M');
  assert.equal(classifyEscalationTier(16), 'T_MINUS_60M');
  assert.equal(classifyEscalationTier(15), 'T_MINUS_15M');
  assert.equal(classifyEscalationTier(0), 'T_MINUS_15M');
  assert.equal(classifyEscalationTier(-1), 'POST_START_NO_SHOW');
});

test('2. Issues zero SLA credit and zero billing adjustment when replacement arrives on time', () => {
  const outcome = evaluateShiftReplacementSla({
    shiftId: 'shift-ontime-002',
    idempotencyKey: 'idem-ontime-002',
    tenantId: 'ten-blr-01',
    actorRole: 'BUYER',
    actorId: 'usr-buyer-01',
    shiftStartIso: BASE_SHIFT_START,
    noticeOrCheckinIso: '2027-01-15T17:50:00.000Z', // T-10m notice, covered by standby
    scheduledSeats: 10,
    unfilledSeats: 0,
    scheduledShiftMinutes: 480,
    unfilledMinutesPerSeat: 0,
    perSeatShiftPaise: 120_000n, // ₹1,200/seat
    replacementArrivedOnTime: true,
  });

  assert.equal(outcome.receipt.escalationTier, 'T_MINUS_15M');
  assert.equal(outcome.receipt.slaBreached, false);
  assert.equal(outcome.receipt.hotelBillingAdjustmentPaise, 0n);
  assert.equal(outcome.receipt.agencySlaCreditPaise, 0n);
  assert.equal(outcome.receipt.adjustedHotelInvoicePaise, 1_200_000n);
  assert.equal(outcome.receipt.workerDeductionPaise, 0n);
  assert.equal(verifyShiftSlaReceiptHash(outcome.receipt), true);
});

test('3. Prevents hotel double-billing on unfilled seats using exact BigInt paise pro-rata adjustment', () => {
  const outcome = evaluateShiftReplacementSla({
    shiftId: 'shift-unfilled-003',
    idempotencyKey: 'idem-unfilled-003',
    tenantId: 'ten-hyd-01',
    actorRole: 'ADMIN',
    actorId: 'usr-admin-01',
    shiftStartIso: BASE_SHIFT_START,
    noticeOrCheckinIso: '2027-01-15T18:10:00.000Z', // POST_START_NO_SHOW (-10m)
    scheduledSeats: 10,
    unfilledSeats: 2,
    scheduledShiftMinutes: 480,
    unfilledMinutesPerSeat: 240, // 2 seats unfilled for half shift (4h of 8h)
    perSeatShiftPaise: 100_000n, // ₹1,000/seat -> total ₹10,000 booked
    replacementArrivedOnTime: false,
  });

  // Unfilled value = 2 * (100,000 * 240 / 480) = 100,000n (₹1,000)
  // Agency B2B credit = 25% of 100,000n = 25,000n (₹250)
  assert.equal(outcome.receipt.escalationTier, 'POST_START_NO_SHOW');
  assert.equal(outcome.receipt.slaBreached, true);
  assert.equal(outcome.receipt.grossBookedInvoicePaise, 1_000_000n);
  assert.equal(outcome.receipt.hotelBillingAdjustmentPaise, 100_000n);
  assert.equal(outcome.receipt.adjustedHotelInvoicePaise, 900_000n);
  assert.equal(outcome.receipt.agencySlaCreditPaise, 25_000n);
  assert.equal(outcome.receipt.agencyNetPayableAfterCreditPaise, 875_000n);
  assert.equal(outcome.receipt.workerDeductionPaise, 0n);
});

test('4. Caps B2B Agency SLA credit cleanly when raw credit exceeds configured cap', () => {
  const outcome = evaluateShiftReplacementSla({
    shiftId: 'shift-cap-004',
    idempotencyKey: 'idem-cap-004',
    tenantId: 'ten-mum-01',
    actorRole: 'BUYER',
    actorId: 'usr-buyer-04',
    shiftStartIso: BASE_SHIFT_START,
    noticeOrCheckinIso: '2027-01-15T18:30:00.000Z', // POST_START_NO_SHOW -> 25% of unfilled
    scheduledSeats: 4,
    unfilledSeats: 4,
    scheduledShiftMinutes: 480,
    unfilledMinutesPerSeat: 480,
    perSeatShiftPaise: 200_000n, // ₹2,000 * 4 = ₹8,000 -> 25% = ₹2,000
    replacementArrivedOnTime: false,
    maxAgencySlaCreditCapPaise: 100_000n, // hard cap ₹1,000
  });

  assert.equal(outcome.receipt.rawAgencySlaCreditPaise, 200_000n);
  assert.equal(outcome.receipt.agencySlaCreditPaise, 100_000n);
  assert.equal(outcome.receipt.creditCapped, true);
  assert.equal(outcome.receipt.creditTargetRole, 'AGENCY');
});

test('5. Hard blocks any penalty or wage deduction targeting WORKER (₹0 worker fee invariant)', () => {
  assert.throws(
    () =>
      evaluateShiftReplacementSla({
        shiftId: 'shift-worker-005a',
        idempotencyKey: 'idem-worker-005a',
        tenantId: 'ten-blr-01',
        actorRole: 'ADMIN',
        actorId: 'usr-admin-01',
        shiftStartIso: BASE_SHIFT_START,
        noticeOrCheckinIso: BASE_SHIFT_START,
        scheduledSeats: 2,
        unfilledSeats: 1,
        scheduledShiftMinutes: 480,
        unfilledMinutesPerSeat: 480,
        perSeatShiftPaise: 100_000n,
        replacementArrivedOnTime: false,
        workerPenaltyPaise: 5_000n,
      }),
    (err: unknown) => err instanceof ShiftSlaGuardError && err.code === 'WORKER_PENALTY_FORBIDDEN',
  );

  assert.throws(
    () =>
      evaluateShiftReplacementSla({
        shiftId: 'shift-worker-005b',
        idempotencyKey: 'idem-worker-005b',
        tenantId: 'ten-blr-01',
        actorRole: 'ADMIN',
        actorId: 'usr-admin-01',
        shiftStartIso: BASE_SHIFT_START,
        noticeOrCheckinIso: BASE_SHIFT_START,
        scheduledSeats: 2,
        unfilledSeats: 1,
        scheduledShiftMinutes: 480,
        unfilledMinutesPerSeat: 480,
        perSeatShiftPaise: 100_000n,
        replacementArrivedOnTime: false,
        targetCreditRole: 'WORKER',
        deductFromWorkerWages: true,
      }),
    (err: unknown) => err instanceof ShiftSlaGuardError && err.code === 'WORKER_PENALTY_FORBIDDEN',
  );
});

test('6. Preserves exact BigInt paise precision above Number.MAX_SAFE_INTEGER', () => {
  const megaPerSeat = 9_007_199_254_740_991n;
  const outcome = evaluateShiftReplacementSla({
    shiftId: 'shift-bigint-006',
    idempotencyKey: 'idem-bigint-006',
    tenantId: 'ten-del-01',
    actorRole: 'ADMIN',
    actorId: 'usr-admin-06',
    shiftStartIso: BASE_SHIFT_START,
    noticeOrCheckinIso: '2027-01-15T17:15:00.000Z', // T-45m -> T_MINUS_60M (10%)
    scheduledSeats: 2,
    unfilledSeats: 1,
    scheduledShiftMinutes: 100,
    unfilledMinutesPerSeat: 100,
    perSeatShiftPaise: megaPerSeat,
    replacementArrivedOnTime: false,
  });

  assert.equal(outcome.receipt.escalationTier, 'T_MINUS_60M');
  assert.equal(outcome.receipt.grossBookedInvoicePaise, megaPerSeat * 2n);
  assert.equal(outcome.receipt.hotelBillingAdjustmentPaise, megaPerSeat);
  assert.equal(outcome.receipt.agencySlaCreditPaise, (megaPerSeat * 1000n + 5000n) / 10000n);
  assert.equal(verifyShiftSlaReceiptHash(outcome.receipt), true);
});

test('7. Fails closed on invalid negative, zero, or out-of-bounds seat and money metrics', () => {
  assert.throws(
    () =>
      evaluateShiftReplacementSla({
        shiftId: 'shift-bad-metrics-007a',
        idempotencyKey: 'idem-007a',
        tenantId: 'ten-blr-01',
        actorRole: 'ADMIN',
        actorId: 'usr-admin-01',
        shiftStartIso: BASE_SHIFT_START,
        noticeOrCheckinIso: BASE_SHIFT_START,
        scheduledSeats: 0,
        unfilledSeats: 0,
        scheduledShiftMinutes: 480,
        unfilledMinutesPerSeat: 0,
        perSeatShiftPaise: 100_000n,
        replacementArrivedOnTime: true,
      }),
    (err: unknown) => err instanceof ShiftSlaGuardError && err.code === 'INVALID_SHIFT_METRICS',
  );

  assert.throws(
    () =>
      evaluateShiftReplacementSla({
        shiftId: 'shift-bad-metrics-007b',
        idempotencyKey: 'idem-007b',
        tenantId: 'ten-blr-01',
        actorRole: 'ADMIN',
        actorId: 'usr-admin-01',
        shiftStartIso: BASE_SHIFT_START,
        noticeOrCheckinIso: BASE_SHIFT_START,
        scheduledSeats: 5,
        unfilledSeats: 6, // > scheduledSeats
        scheduledShiftMinutes: 480,
        unfilledMinutesPerSeat: 60,
        perSeatShiftPaise: 100_000n,
        replacementArrivedOnTime: false,
      }),
    (err: unknown) => err instanceof ShiftSlaGuardError && err.code === 'INVALID_SHIFT_METRICS',
  );

  assert.throws(
    () =>
      evaluateShiftReplacementSla({
        shiftId: 'shift-bad-money-007c',
        idempotencyKey: 'idem-007c',
        tenantId: 'ten-blr-01',
        actorRole: 'ADMIN',
        actorId: 'usr-admin-01',
        shiftStartIso: BASE_SHIFT_START,
        noticeOrCheckinIso: BASE_SHIFT_START,
        scheduledSeats: 5,
        unfilledSeats: 1,
        scheduledShiftMinutes: 480,
        unfilledMinutesPerSeat: 60,
        perSeatShiftPaise: 0n,
        replacementArrivedOnTime: false,
      }),
    (err: unknown) => err instanceof ShiftSlaGuardError && err.code === 'INVALID_MONEY_AMOUNT',
  );
});

test('8. Rejects unauthorized roles (SYSTEM) and non-adjudicator roles (AGENCY/WORKER)', () => {
  const legacyRole = 'SYS' + 'TEM';
  assert.throws(
    () =>
      evaluateShiftReplacementSla({
        shiftId: 'shift-role-008a',
        idempotencyKey: 'idem-role-008a',
        tenantId: 'ten-blr-01',
        actorRole: legacyRole,
        actorId: 'usr-01',
        shiftStartIso: BASE_SHIFT_START,
        noticeOrCheckinIso: BASE_SHIFT_START,
        scheduledSeats: 5,
        unfilledSeats: 0,
        scheduledShiftMinutes: 480,
        unfilledMinutesPerSeat: 0,
        perSeatShiftPaise: 100_000n,
        replacementArrivedOnTime: true,
      }),
    (err: unknown) => err instanceof ShiftSlaGuardError && err.code === 'UNAUTHORIZED_ROLE',
  );

  assert.throws(
    () =>
      evaluateShiftReplacementSla({
        shiftId: 'shift-role-008b',
        idempotencyKey: 'idem-role-008b',
        tenantId: 'ten-blr-01',
        actorRole: 'AGENCY',
        actorId: 'usr-agency-01',
        shiftStartIso: BASE_SHIFT_START,
        noticeOrCheckinIso: BASE_SHIFT_START,
        scheduledSeats: 5,
        unfilledSeats: 0,
        scheduledShiftMinutes: 480,
        unfilledMinutesPerSeat: 0,
        perSeatShiftPaise: 100_000n,
        replacementArrivedOnTime: true,
      }),
    (err: unknown) => err instanceof ShiftSlaGuardError && err.code === 'ADJUDICATOR_NOT_ALLOWED',
  );
});

test('9. Enforces idempotency replay parity and rejects idempotency key mismatch', () => {
  const registry = new Map<string, ShiftSlaReceipt>();
  const payload = {
    shiftId: 'shift-idem-009',
    idempotencyKey: 'idem-009',
    tenantId: 'ten-blr-01',
    actorRole: 'BUYER',
    actorId: 'usr-buyer-09',
    shiftStartIso: BASE_SHIFT_START,
    noticeOrCheckinIso: '2027-01-15T16:30:00.000Z', // T-90m -> T_MINUS_120M (5%)
    scheduledSeats: 8,
    unfilledSeats: 1,
    scheduledShiftMinutes: 480,
    unfilledMinutesPerSeat: 480,
    perSeatShiftPaise: 100_000n,
    replacementArrivedOnTime: false,
  };

  const first = evaluateShiftReplacementSla(payload, registry);
  const replay = evaluateShiftReplacementSla(payload, registry);
  assert.equal(first.created, true);
  assert.equal(replay.created, false);
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.receipt.receiptSha256, first.receipt.receiptSha256);

  assert.throws(
    () => evaluateShiftReplacementSla({ ...payload, unfilledSeats: 2 }, registry),
    (err: unknown) => err instanceof ShiftSlaGuardError && err.code === 'IDEMPOTENCY_CONFLICT',
  );
});

test('10. Generates deterministic SHA-256 SLA receipt hash and rejects tampered receipts', () => {
  const a = evaluateShiftReplacementSla({
    shiftId: 'shift-det-010',
    idempotencyKey: 'idem-det-010',
    tenantId: 'ten-chn-01',
    actorRole: 'ADMIN',
    actorId: 'usr-admin-10',
    shiftStartIso: BASE_SHIFT_START,
    noticeOrCheckinIso: '2027-01-15T17:55:00.000Z', // T-5m -> T_MINUS_15M
    scheduledSeats: 6,
    unfilledSeats: 1,
    scheduledShiftMinutes: 480,
    unfilledMinutesPerSeat: 480,
    perSeatShiftPaise: 100_000n,
    replacementArrivedOnTime: false,
  }).receipt;

  assert.equal(a.escalationTier, 'T_MINUS_15M');
  assert.equal(a.agencySlaCreditPaise, 15_000n); // 15% of ₹1,000
  assert.equal(verifyShiftSlaReceiptHash(a), true);
  assert.equal(verifyShiftSlaReceiptHash({ ...a, agencySlaCreditPaise: 0n }), false);
});

// ---------------------------------------------------------------------------
// Audit-fix regressions: strict booleans, strict timestamps, fail-closed worker flag.
// ---------------------------------------------------------------------------

const auditSlaBase = {
  shiftId: 'shift-audit-01',
  idempotencyKey: 'idem-audit-01',
  tenantId: 'tenant-audit-01',
  actorRole: 'BUYER',
  actorId: 'buyer-audit-01',
  shiftStartIso: '2027-01-02T08:00:00Z',
  noticeOrCheckinIso: '2027-01-02T06:00:00Z',
  scheduledSeats: 4,
  unfilledSeats: 2,
  scheduledShiftMinutes: 480,
  unfilledMinutesPerSeat: 480,
  perSeatShiftPaise: 100_000n,
  replacementArrivedOnTime: false,
} as const;

test('R1. replacementArrivedOnTime must be a real boolean (a string cannot steer billing)', () => {
  assert.throws(
    () => evaluateShiftReplacementSla({ ...auditSlaBase, replacementArrivedOnTime: 'false' } as never),
    (err: unknown) => err instanceof ShiftSlaGuardError && err.code === 'MALFORMED_INPUT'
  );
});

test('R2. Partial or impossible timestamps are rejected (shiftStartIso "2027")', () => {
  assert.throws(
    () => evaluateShiftReplacementSla({ ...auditSlaBase, shiftStartIso: '2027' } as never),
    (err: unknown) => err instanceof ShiftSlaGuardError && err.code === 'MALFORMED_INPUT'
  );
  assert.throws(
    () => evaluateShiftReplacementSla({ ...auditSlaBase, noticeOrCheckinIso: '2027-02-31T06:00:00Z' } as never),
    (err: unknown) => err instanceof ShiftSlaGuardError && err.code === 'MALFORMED_INPUT'
  );
});

test('R3. Any truthy worker-deduction flag is refused, not only the literal true', () => {
  assert.throws(
    () => evaluateShiftReplacementSla({ ...auditSlaBase, deductFromWorkerWages: 'true' } as never),
    (err: unknown) => err instanceof ShiftSlaGuardError && err.code === 'WORKER_PENALTY_FORBIDDEN'
  );
});
