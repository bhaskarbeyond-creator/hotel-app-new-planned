import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CrossTenantQuotaError,
  DEFAULT_BOOKING_WINDOW_MS,
  DEFAULT_EXPORT_WINDOW_MS,
  DEFAULT_WEBHOOK_WINDOW_MS,
  QuotaExceededError,
  QuotaInputError,
  QuotaReservationConflictError,
  TenantQuotaEnforcer,
  createTenantQuotaEnforcer,
} from './v4TenantQuotaEnforcer';

const TENANT_A = 'tenant-alpha-001';
const TENANT_B = 'tenant-beta-002';

test('[TQ-01] Enforces all four per-tenant quota dimensions cleanly and fails closed with 429 QUOTA_EXCEEDED', () => {
  let now = 1_700_000_000_000;
  const enforcer = createTenantQuotaEnforcer({
    now: () => now,
    defaultLimits: {
      maxBookingsPerDay: 2,
      maxWorkersPerTenant: 3,
      maxExportsPerHour: 1,
      maxWebhooksPerTenant: 2,
    },
  });

  // Bookings: 2 allowed, 3rd denied
  enforcer.reserve({ tenantId: TENANT_A, resource: 'bookingsPerDay', quantity: 2 }).commit();
  const deniedBooking = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'bookingsPerDay', quantity: 1 });
  assert.equal(deniedBooking.ok, false);
  assert.equal(deniedBooking.status, 429);
  assert.equal(deniedBooking.code, 'QUOTA_EXCEEDED');
  assert.equal(Number.isInteger(deniedBooking.retryAfterSec), true);
  assert.ok(deniedBooking.retryAfterSec >= 1);

  // Workers: 3 allowed, 4th throws QuotaExceededError
  enforcer.reserve({ tenantId: TENANT_A, resource: 'workersPerTenant', quantity: 3 }).commit();
  assert.throws(
    () => enforcer.reserve({ tenantId: TENANT_A, resource: 'workersPerTenant', quantity: 1 }),
    (err: unknown) =>
      err instanceof QuotaExceededError &&
      err.status === 429 &&
      err.code === 'QUOTA_EXCEEDED' &&
      err.retryAfterSec >= 1 &&
      err.toJSON().status === 429
  );

  // Exports: 1 allowed, 2nd denied
  enforcer.reserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 1 }).commit();
  const deniedExport = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 1 });
  assert.equal(deniedExport.ok, false);
  assert.equal(deniedExport.status, 429);

  // Webhooks: 2 allowed, 3rd denied
  enforcer.reserve({ tenantId: TENANT_A, resource: 'webhooksPerTenant', quantity: 2 }).commit();
  const deniedWebhook = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'webhooksPerTenant', quantity: 1 });
  assert.equal(deniedWebhook.ok, false);
  assert.equal(deniedWebhook.status, 429);
  assert.equal(deniedWebhook.retryAfterSec, DEFAULT_WEBHOOK_WINDOW_MS / 1000);
});

test('[TQ-02] Deterministic rolling window eviction and sub-second retryAfterSec ceil invariant (>= 1)', () => {
  let now = 1_700_000_000_000;
  const enforcer = createTenantQuotaEnforcer({
    now: () => now,
    windowMode: 'rolling',
    defaultLimits: {
      maxBookingsPerDay: 100,
      maxWorkersPerTenant: 50,
      maxExportsPerHour: 2,
      maxWebhooksPerTenant: 10,
    },
  });

  // First export at t=0, second export at t=+10s
  enforcer.reserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 1 }).commit();
  now += 10_000;
  enforcer.reserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 1 }).commit();

  // Advance to 500ms before the oldest export expires (3,599,500ms after t=0)
  now = 1_700_000_000_000 + DEFAULT_EXPORT_WINDOW_MS - 500;
  const deniedSubSec = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 1 });
  assert.equal(deniedSubSec.ok, false);
  assert.equal(deniedSubSec.status, 429);
  assert.equal(deniedSubSec.retryAfterSec, 1); // ceil(500/1000) === 1

  // Advance 500ms -> oldest export rolled out, 1 slot free, 2nd still active
  now += 500;
  const allowed = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 1 });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.remaining, 0);
  allowed.reservation.commit();

  // Next request waits for the t=+10s export (which expires in 10s)
  const deniedSecond = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 1 });
  assert.equal(deniedSecond.ok, false);
  assert.equal(deniedSecond.retryAfterSec, 10);
});

test('[TQ-03] Deterministic fixed UTC bucket window rollover resets precisely on bucket boundary', () => {
  // Align to exact 1-hour bucket boundary + 58 minutes (120 seconds left in bucket)
  const bucketBase = Math.floor(1_700_000_000_000 / DEFAULT_EXPORT_WINDOW_MS) * DEFAULT_EXPORT_WINDOW_MS;
  let now = bucketBase + DEFAULT_EXPORT_WINDOW_MS - 120_000;

  const enforcer = new TenantQuotaEnforcer({
    now: () => now,
    windowMode: 'bucket',
    defaultLimits: {
      maxBookingsPerDay: 5,
      maxWorkersPerTenant: 10,
      maxExportsPerHour: 2,
      maxWebhooksPerTenant: 10,
    },
  });

  enforcer.reserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 2 }).commit();
  const denied = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 1 });
  assert.equal(denied.ok, false);
  assert.equal(denied.retryAfterSec, 120);

  // Move to 1ms before bucket boundary -> still denied, retryAfterSec === 1
  now = bucketBase + DEFAULT_EXPORT_WINDOW_MS - 1;
  const deniedLastMs = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 1 });
  assert.equal(deniedLastMs.ok, false);
  assert.equal(deniedLastMs.retryAfterSec, 1);

  // Cross into next bucket -> full quota available
  now = bucketBase + DEFAULT_EXPORT_WINDOW_MS;
  const fresh = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 2 });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.remaining, 0);
});

test('[TQ-04] Burst sub-window protection rejects spikes without mutating primary or burst counters', () => {
  let now = 1_700_000_000_000;
  const enforcer = createTenantQuotaEnforcer({
    now: () => now,
    defaultLimits: {
      maxBookingsPerDay: 100,
      maxWorkersPerTenant: 50,
      maxExportsPerHour: 20,
      maxWebhooksPerTenant: 20,
    },
    burst: {
      webhooksPerTenant: { maxBurst: 3, windowMs: 10_000 },
    },
  });

  enforcer.reserve({ tenantId: TENANT_A, resource: 'webhooksPerTenant', quantity: 2 }).commit();
  // Requesting 2 more hits burst limit (2 + 2 > 3) even though primary limit (20) has plenty of headroom
  const burstDenied = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'webhooksPerTenant', quantity: 2 });
  assert.equal(burstDenied.ok, false);
  assert.equal(burstDenied.status, 429);
  assert.equal(burstDenied.burstExceeded, true);
  assert.equal(burstDenied.retryAfterSec, 10);

  // Primary ledger was NOT polluted by the rejected burst attempt
  const snap = enforcer.getSnapshot(TENANT_A);
  assert.equal(snap.resources.webhooksPerTenant.used, 2);
  assert.equal(snap.resources.webhooksPerTenant.burst?.used, 2);

  // Quantity 1 still fits burst limit (2 + 1 <= 3)
  const okOne = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'webhooksPerTenant', quantity: 1 });
  assert.equal(okOne.ok, true);
  okOne.reservation.commit();

  // After burst window elapses, primary retains 3 used while burst resets to 0
  now += 10_000;
  const afterBurst = enforcer.getSnapshot(TENANT_A);
  assert.equal(afterBurst.resources.webhooksPerTenant.used, 3);
  assert.equal(afterBurst.resources.webhooksPerTenant.burst?.used, 0);
});

test('[TQ-05] Atomic reserve/rollback and withQuota prevent capacity leaks on downstream failure', async () => {
  let now = 1_700_000_000_000;
  const enforcer = createTenantQuotaEnforcer({
    now: () => now,
    defaultLimits: {
      maxBookingsPerDay: 2,
      maxWorkersPerTenant: 5,
      maxExportsPerHour: 2,
      maxWebhooksPerTenant: 5,
    },
    burst: {
      bookingsPerDay: { maxBurst: 2, windowMs: 10_000 },
    },
  });

  // Explicit reserve -> rollback restores both primary & burst capacity
  const r1 = enforcer.reserve({ tenantId: TENANT_A, resource: 'bookingsPerDay', quantity: 2 });
  assert.equal(enforcer.getSnapshot(TENANT_A).resources.bookingsPerDay.remaining, 0);
  r1.rollback();
  const snapAfterManualRb = enforcer.getSnapshot(TENANT_A);
  assert.equal(snapAfterManualRb.resources.bookingsPerDay.used, 0);
  assert.equal(snapAfterManualRb.resources.bookingsPerDay.burst?.used, 0);

  // withQuota propagates downstream error cleanly and auto-rolls back reservation
  await assert.rejects(
    () =>
      enforcer.withQuota({ tenantId: TENANT_A, resource: 'bookingsPerDay', quantity: 2 }, async () => {
        assert.equal(enforcer.getSnapshot(TENANT_A).resources.bookingsPerDay.used, 2);
        throw new Error('DOWNSTREAM_PG_SERIALIZATION_FAILURE');
      }),
    /DOWNSTREAM_PG_SERIALIZATION_FAILURE/
  );

  // Zero leaked capacity after failure; subsequent operation succeeds and commits
  assert.equal(enforcer.getSnapshot(TENANT_A).resources.bookingsPerDay.used, 0);
  const val = await enforcer.withQuota(
    { tenantId: TENANT_A, resource: 'bookingsPerDay', quantity: 2 },
    async () => 'BOOKING_OK'
  );
  assert.equal(val, 'BOOKING_OK');
  assert.equal(enforcer.getSnapshot(TENANT_A).resources.bookingsPerDay.committed, 2);
});

test('[TQ-06] Reservation state machine enforces idempotency, rejects invalid transitions, and reclaims expired leases', () => {
  let now = 1_700_000_000_000;
  const enforcer = createTenantQuotaEnforcer({
    now: () => now,
    reservationLeaseMs: 5_000,
    defaultLimits: {
      maxBookingsPerDay: 2,
      maxWorkersPerTenant: 2,
      maxExportsPerHour: 2,
      maxWebhooksPerTenant: 2,
    },
  });

  // 1. Double commit is idempotent and never double-counts
  const r1 = enforcer.reserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 1 });
  const c1 = r1.commit();
  const c2 = r1.commit();
  assert.equal(c1.idempotent, false);
  assert.equal(c2.idempotent, true);
  assert.equal(enforcer.getSnapshot(TENANT_A).resources.exportsPerHour.committed, 1);

  // 2. Rollback after commit -> 409 RESERVATION_STATE_CONFLICT
  assert.throws(
    () => r1.rollback(),
    (err: unknown) => err instanceof QuotaReservationConflictError && err.status === 409
  );

  // 3. Double rollback is idempotent; commit after rollback -> 409 RESERVATION_STATE_CONFLICT
  const r2 = enforcer.reserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 1 });
  assert.equal(r2.rollback().idempotent, false);
  assert.equal(r2.rollback().idempotent, true);
  assert.throws(
    () => r2.commit(),
    (err: unknown) => err instanceof QuotaReservationConflictError && err.status === 409
  );

  // 4. Abandoned reservation expires cleanly after leaseMs, reclaiming slot
  const abandoned = enforcer.reserve({ tenantId: TENANT_A, resource: 'exportsPerHour', quantity: 1 });
  assert.equal(enforcer.getSnapshot(TENANT_A).resources.exportsPerHour.reserved, 1);
  now += 5_000;
  assert.equal(abandoned.getStatus(), 'EXPIRED');
  assert.equal(enforcer.getSnapshot(TENANT_A).resources.exportsPerHour.reserved, 0);
  assert.throws(
    () => abandoned.commit(),
    (err: unknown) => err instanceof QuotaReservationConflictError && err.status === 409
  );
});

test('[TQ-07] Capacity-mode workersPerTenant tracks active workers across commits and explicit releaseCapacity', () => {
  let now = 1_700_000_000_000;
  const enforcer = createTenantQuotaEnforcer({
    now: () => now,
    capacityRetryAfterSec: 45,
    defaultLimits: {
      maxBookingsPerDay: 10,
      maxWorkersPerTenant: 3,
      maxExportsPerHour: 10,
      maxWebhooksPerTenant: 10,
    },
  });

  enforcer.reserve({ tenantId: TENANT_A, resource: 'workersPerTenant', quantity: 3 }).commit();
  // Time advance alone does NOT expire committed active workers
  now += DEFAULT_BOOKING_WINDOW_MS * 10;
  const denied = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'workersPerTenant', quantity: 1 });
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 429);
  assert.equal(denied.retryAfterSec, 45);

  // Releasing 2 decommissioned workers frees exact capacity; over-releasing fails closed
  const remainingCommitted = enforcer.releaseCapacity(TENANT_A, 'workersPerTenant', 2);
  assert.equal(remainingCommitted, 1);
  assert.throws(
    () => enforcer.releaseCapacity(TENANT_A, 'workersPerTenant', 2),
    (err: unknown) => err instanceof QuotaInputError && err.status === 400
  );

  const readded = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'workersPerTenant', quantity: 2 });
  assert.equal(readded.ok, true);
});

test('[TQ-08] Strict tenant isolation and cross-tenant mismatch rejection (403 CROSS_TENANT_FORBIDDEN)', () => {
  const enforcer = createTenantQuotaEnforcer({
    allowedTenants: [TENANT_A, TENANT_B],
    defaultLimits: {
      maxBookingsPerDay: 1,
      maxWorkersPerTenant: 1,
      maxExportsPerHour: 1,
      maxWebhooksPerTenant: 1,
    },
    tenantLimits: {
      [TENANT_B]: { maxBookingsPerDay: 5 },
    },
  });

  const resA = enforcer.reserve({ tenantId: TENANT_A, resource: 'bookingsPerDay', quantity: 1 });

  // Tenant A exhausted -> Tenant B remains completely unaffected with its own limit override (5)
  assert.equal(enforcer.tryReserve({ tenantId: TENANT_A, resource: 'bookingsPerDay', quantity: 1 }).ok, false);
  const resB = enforcer.tryReserve({ tenantId: TENANT_B, resource: 'bookingsPerDay', quantity: 3 });
  assert.equal(resB.ok, true);
  assert.equal(resB.limit, 5);
  assert.equal(resB.remaining, 2);

  // Cross-tenant commit / rollback blocked with 403
  assert.throws(
    () => enforcer.commit(resA.id, TENANT_B),
    (err: unknown) => err instanceof CrossTenantQuotaError && err.status === 403 && err.code === 'CROSS_TENANT_FORBIDDEN'
  );
  assert.throws(
    () => enforcer.rollback(resA.id, TENANT_B),
    (err: unknown) => err instanceof CrossTenantQuotaError && err.status === 403
  );

  // expectedTenantId / actorTenantId mismatch and unlisted tenant blocked with 403
  assert.throws(
    () => enforcer.reserve({ tenantId: TENANT_A, expectedTenantId: TENANT_B, resource: 'exportsPerHour' }),
    (err: unknown) => err instanceof CrossTenantQuotaError && err.status === 403
  );
  assert.throws(
    () => enforcer.reserve({ tenantId: TENANT_A, actorTenantId: TENANT_B, resource: 'exportsPerHour' }),
    (err: unknown) => err instanceof CrossTenantQuotaError && err.status === 403
  );
  assert.throws(
    () => enforcer.reserve({ tenantId: 'tenant-rogue-999', resource: 'exportsPerHour' }),
    (err: unknown) => err instanceof CrossTenantQuotaError && err.status === 403
  );
});

test('[TQ-09] Rejects invalid, negative, zero, fractional, NaN/Infinity quantities, bad tenant IDs, and bad configs', () => {
  assert.throws(
    () =>
      createTenantQuotaEnforcer({
        defaultLimits: {
          maxBookingsPerDay: -1,
          maxWorkersPerTenant: 1,
          maxExportsPerHour: 1,
          maxWebhooksPerTenant: 1,
        },
      }),
    (err: unknown) => err instanceof QuotaInputError && err.status === 400
  );

  const enforcer = createTenantQuotaEnforcer({
    defaultLimits: {
      maxBookingsPerDay: 10,
      maxWorkersPerTenant: 10,
      maxExportsPerHour: 10,
      maxWebhooksPerTenant: 10,
    },
  });

  for (const badQty of [-5, -1, 0, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(
      () => enforcer.tryReserve({ tenantId: TENANT_A, resource: 'bookingsPerDay', quantity: badQty }),
      (err: unknown) => err instanceof QuotaInputError && err.status === 400 && err.code === 'INVALID_QUANTITY'
    );
  }

  for (const badTenant of ['', '  ', ' tenant-a ', '*', 'all', 'global', 'any', '../tenant', 'bad tenant!']) {
    assert.throws(
      () => enforcer.tryReserve({ tenantId: badTenant, resource: 'bookingsPerDay', quantity: 1 }),
      (err: unknown) => err instanceof QuotaInputError && err.status === 400 && err.code === 'INVALID_TENANT_ID'
    );
  }

  assert.throws(
    () => enforcer.tryReserve({ tenantId: TENANT_A, resource: 'bookingsPerDay', nowMs: Number.NaN }),
    (err: unknown) => err instanceof QuotaInputError && err.status === 400 && err.code === 'INVALID_TIMESTAMP'
  );
});

test('[TQ-10] Single request larger than limit or zero-configured quota fails closed with integer retryAfterSec >= 1', () => {
  const enforcer = createTenantQuotaEnforcer({
    defaultLimits: {
      maxBookingsPerDay: 5,
      maxWorkersPerTenant: 0,
      maxExportsPerHour: 3,
      maxWebhooksPerTenant: 4,
    },
  });

  // Requesting 6 when limit is 5 -> 429 QUOTA_EXCEEDED without mutating state
  const oversized = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'bookingsPerDay', quantity: 6 });
  assert.equal(oversized.ok, false);
  assert.equal(oversized.status, 429);
  assert.equal(oversized.code, 'QUOTA_EXCEEDED');
  assert.equal(oversized.retryAfterSec, DEFAULT_BOOKING_WINDOW_MS / 1000);
  assert.equal(enforcer.getSnapshot(TENANT_A).resources.bookingsPerDay.used, 0);

  // Zero-limit resource hard-blocks with 429 QUOTA_EXCEEDED and integer retryAfterSec >= 1
  const disabled = enforcer.tryReserve({ tenantId: TENANT_A, resource: 'workersPerTenant', quantity: 1 });
  assert.equal(disabled.ok, false);
  assert.equal(disabled.status, 429);
  assert.equal(Number.isInteger(disabled.retryAfterSec), true);
  assert.ok(disabled.retryAfterSec >= 1);
});
