import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { checkPgHealth, createPgPool, withTenantTx } from './db';
import {
  appendShiftMessage,
  claimNextPayoutBatch,
  redeemQrTokenAtomic,
  reserveSponsorBudget,
} from './pgRepositories';

const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? '';
const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WALLET_A = '55555555-5555-4555-8555-555555555501';

const skipReason = DATABASE_URL ? false : 'DATABASE_URL not set (runs in CI postgres16 job)';

test('[PG-01] checkPgHealth succeeds against live PostgreSQL 16', { skip: skipReason }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    const health = await checkPgHealth(pool);
    assert.equal(health.ok, true);
    assert.equal(typeof health.latencyMs, 'number');
    assert.match(health.version ?? '', /PostgreSQL 16/i);
  } finally {
    await pool.end();
  }
});

test('[PG-02] Tenant isolation via RLS: Tenant A cannot read Tenant B rows', { skip: skipReason }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    const msgIdB = crypto.randomUUID();
    await withTenantTx(pool, { tenantId: TENANT_B, role: 'app_runtime' }, async (client) => {
      await appendShiftMessage(client, {
        id: msgIdB,
        tenantId: TENANT_B,
        shiftId: 'SHF-PG-TENANT-B',
        senderRole: 'HOTEL_MANAGER',
        rawBody: 'Tenant B private gate update',
      });
    });

    const visibleToA = await withTenantTx(
      pool,
      { tenantId: TENANT_A, role: 'app_runtime' },
      async (client) => {
        const res = await client.query<{ id: string }>(
          'SELECT id FROM atithi_v14.shift_messages WHERE id = $1',
          [msgIdB]
        );
        return res.rows;
      }
    );
    assert.equal(visibleToA.length, 0);

    const visibleToB = await withTenantTx(
      pool,
      { tenantId: TENANT_B, role: 'app_runtime' },
      async (client) => {
        const res = await client.query<{ id: string }>(
          'SELECT id FROM atithi_v14.shift_messages WHERE id = $1',
          [msgIdB]
        );
        return res.rows;
      }
    );
    assert.equal(visibleToB.length, 1);
  } finally {
    await pool.end();
  }
});

test('[PG-03] redeemQrTokenAtomic succeeds once and returns REPLAY_DETECTED on replay', { skip: skipReason }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    const jti = `pg-it-jti-${crypto.randomUUID()}`;
    const expiresAt = new Date(Date.now() + 5 * 60_000);

    const first = await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, (client) =>
      redeemQrTokenAtomic(client, {
        tenantId: TENANT_A,
        jti,
        venueId: 'VENUE-PG-1',
        assignmentId: 'ASG-PG-1',
        expiresAt,
      })
    );
    assert.equal(first.redeemed, true);

    const second = await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, (client) =>
      redeemQrTokenAtomic(client, {
        tenantId: TENANT_A,
        jti,
        venueId: 'VENUE-PG-1',
        assignmentId: 'ASG-PG-1',
        expiresAt,
      })
    );
    assert.deepEqual(second, { redeemed: false, reason: 'REPLAY_DETECTED' });
  } finally {
    await pool.end();
  }
});

test('[PG-04] claimNextPayoutBatch uses FOR UPDATE SKIP LOCKED with zero double-claims', { skip: skipReason }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL, max: 6 });
  try {
    const id1 = crypto.randomUUID();
    const id2 = crypto.randomUUID();

    // Seed two due PENDING payout rows under Tenant A
    await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
      await client.query(
        `INSERT INTO atithi_v14.payout_outbox (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts)
         VALUES
           ($1, $2, $3, 50000, 'UPI', 'PENDING', 0, 5),
           ($1, $4, $5, 60000, 'UPI', 'PENDING', 0, 5)`,
        [TENANT_A, id1, `pg-claim-${id1}`, id2, `pg-claim-${id2}`]
      );
    });

    // Two concurrent transactions hold locks simultaneously before releasing
    const client1 = await pool.connect();
    const client2 = await pool.connect();
    try {
      await client1.query('BEGIN');
      await client1.query('SET LOCAL ROLE app_runtime');
      await client1.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT_A]);

      await client2.query('BEGIN');
      await client2.query('SET LOCAL ROLE app_runtime');
      await client2.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT_A]);

      const batch1 = await claimNextPayoutBatch(client1, 1);
      const batch2 = await claimNextPayoutBatch(client2, 1);

      await client1.query('COMMIT');
      await client2.query('COMMIT');

      assert.equal(batch1.length, 1);
      assert.equal(batch2.length, 1);
      assert.notEqual(batch1[0].id, batch2[0].id);
      assert.equal(batch1[0].status, 'DISPATCHING');
      assert.equal(batch2[0].status, 'DISPATCHING');
      assert.equal(batch1[0].attempts, 1);
      assert.equal(batch2[0].attempts, 1);
    } catch (err) {
      await client1.query('ROLLBACK').catch(() => {});
      await client2.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client1.release();
      client2.release();
    }
  } finally {
    await pool.end();
  }
});

test('[PG-05] appendShiftMessage redacts raw phone/email server-side with leak_blocked=true', { skip: skipReason }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    const saved = await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, (client) =>
      appendShiftMessage(client, {
        tenantId: TENANT_A,
        shiftId: 'SHF-PG-DLP-1',
        senderRole: 'WORKER',
        rawBody: 'Call me at +91 98765 43210 or mail staff@example.com at gate 2',
      })
    );
    assert.equal(saved.leakBlocked, true);
    assert.ok(saved.leakCodes.includes('PHONE_NUMBER_LEAK'));
    assert.ok(saved.leakCodes.includes('EMAIL_LEAK'));
    assert.equal(saved.bodySanitized.includes('98765'), false);
    assert.equal(saved.bodySanitized.includes('staff@example.com'), false);
  } finally {
    await pool.end();
  }
});

test('[PG-06] reserveSponsorBudget idempotent retry does not double-debit sponsor_budget_wallets', { skip: skipReason }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    const readReserved = async (): Promise<number> =>
      withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
        const res = await client.query<{ reserved_paise: string }>(
          'SELECT reserved_paise FROM atithi_v14.sponsor_budget_wallets WHERE tenant_id = $1 AND id = $2',
          [TENANT_A, WALLET_A]
        );
        assert.equal(res.rows.length, 1);
        return Number(res.rows[0].reserved_paise);
      });

    const before = await readReserved();
    const idemKey = `pg-idem-${crypto.randomUUID()}`;

    const first = await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, (client) =>
      reserveSponsorBudget(client, {
        tenantId: TENANT_A,
        walletId: WALLET_A,
        idempotencyKey: idemKey,
        trialHotelRef: 'TRIAL-HOTEL-PG-1',
        amountPaise: 77_500,
      })
    );
    assert.equal(first.reserved, true);

    const retry = await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, (client) =>
      reserveSponsorBudget(client, {
        tenantId: TENANT_A,
        walletId: WALLET_A,
        idempotencyKey: idemKey,
        trialHotelRef: 'TRIAL-HOTEL-PG-1',
        amountPaise: 77_500,
      })
    );
    assert.equal(retry.reserved, false);
    assert.equal(retry.reason, 'REPLAY_MATCHED');

    const conflictAmount = await withTenantTx(
      pool,
      { tenantId: TENANT_A, role: 'app_runtime' },
      (client) =>
        reserveSponsorBudget(client, {
          tenantId: TENANT_A,
          walletId: WALLET_A,
          idempotencyKey: idemKey,
          trialHotelRef: 'TRIAL-HOTEL-PG-1',
          amountPaise: 90_000,
        })
    );
    assert.equal(conflictAmount.reserved, false);
    assert.equal(conflictAmount.reason, 'IDEMPOTENCY_CONFLICT');
    if (!conflictAmount.reserved && conflictAmount.reason === 'IDEMPOTENCY_CONFLICT') {
      assert.equal(conflictAmount.existing.amountPaise, 77_500);
    }

    const conflictRef = await withTenantTx(
      pool,
      { tenantId: TENANT_A, role: 'app_runtime' },
      (client) =>
        reserveSponsorBudget(client, {
          tenantId: TENANT_A,
          walletId: WALLET_A,
          idempotencyKey: idemKey,
          trialHotelRef: 'TRIAL-HOTEL-OTHER',
          amountPaise: 77_500,
        })
    );
    assert.equal(conflictRef.reserved, false);
    assert.equal(conflictRef.reason, 'IDEMPOTENCY_CONFLICT');

    const after = await readReserved();
    assert.equal(after - before, 77_500);
  } finally {
    await pool.end();
  }
});

test(
  '[PG-07] Stage 4A Gate 01: pool max=1 alternates Tenant A/B for 100 txns with forced rollbacks and 0 leakage',
  { skip: skipReason },
  async () => {
    const pool = createPgPool({ connectionString: DATABASE_URL, max: 1 });
    try {
      const markerA = crypto.randomUUID();
      const markerB = crypto.randomUUID();

      await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
        await appendShiftMessage(client, {
          id: markerA,
          tenantId: TENANT_A,
          shiftId: 'SHF-GATE01-A',
          senderRole: 'HOTEL_MANAGER',
          rawBody: 'Gate 01 private marker A',
        });
      });

      await withTenantTx(pool, { tenantId: TENANT_B, role: 'app_runtime' }, async (client) => {
        await appendShiftMessage(client, {
          id: markerB,
          tenantId: TENANT_B,
          shiftId: 'SHF-GATE01-B',
          senderRole: 'HOTEL_MANAGER',
          rawBody: 'Gate 01 private marker B',
        });
      });

      let forcedRollbacks = 0;
      let crossTenantWritesBlocked = 0;

      for (let i = 0; i < 100; i++) {
        const isTenantA = i % 2 === 0;
        const activeTenant = isTenantA ? TENANT_A : TENANT_B;
        const otherTenant = isTenantA ? TENANT_B : TENANT_A;
        const ownMarker = isTenantA ? markerA : markerB;
        const otherMarker = isTenantA ? markerB : markerA;
        const forceRollback = i % 10 === 5;

        if (forceRollback) {
          let caughtForced = false;
          try {
            await withTenantTx(
              pool,
              { tenantId: activeTenant, role: 'app_runtime' },
              async (client) => {
                // Attempt an unauthorized cross-tenant write inside a savepoint (must fail RLS 42501)
                await client.query('SAVEPOINT sp_cross_write');
                let rlsBlocked = false;
                try {
                  await client.query(
                    `INSERT INTO atithi_v14.shift_messages (id, tenant_id, shift_id, sender_role, body_sanitized, leak_blocked, leak_codes)
                     VALUES ($1, $2, 'SHF-FORGED', 'WORKER', 'cross-tenant attempt', false, '{}')`,
                    [crypto.randomUUID(), otherTenant]
                  );
                } catch (err) {
                  const code =
                    typeof err === 'object' && err !== null && 'code' in err
                      ? (err as { code?: unknown }).code
                      : undefined;
                  assert.equal(code, '42501', `Expected RLS 42501 on cross-tenant INSERT at iter ${i}`);
                  rlsBlocked = true;
                  crossTenantWritesBlocked++;
                  await client.query('ROLLBACK TO SAVEPOINT sp_cross_write');
                }
                assert.equal(rlsBlocked, true, 'Cross-tenant INSERT was not blocked by RLS');

                // Insert a row that must NOT persist after forced rollback
                await appendShiftMessage(client, {
                  id: crypto.randomUUID(),
                  tenantId: activeTenant,
                  shiftId: `SHF-ROLLBACK-${i}`,
                  senderRole: 'WORKER',
                  rawBody: `Must roll back iter ${i}`,
                });
                throw new Error(`FORCED_ROLLBACK_${i}`);
              }
            );
          } catch (err) {
            assert.equal(
              err instanceof Error && err.message === `FORCED_ROLLBACK_${i}`,
              true,
              `Unexpected error during forced rollback at iter ${i}: ${String(err)}`
            );
            caughtForced = true;
            forcedRollbacks++;
          }
          assert.equal(caughtForced, true);
        } else {
          await withTenantTx(
            pool,
            { tenantId: activeTenant, role: 'app_runtime' },
            async (client) => {
              const guc = await client.query<{ tid: string | null }>(
                "SELECT current_setting('app.tenant_id', true) AS tid"
              );
              assert.equal(guc.rows[0]?.tid, activeTenant);

              const ownRes = await client.query<{ id: string }>(
                'SELECT id FROM atithi_v14.shift_messages WHERE id = $1',
                [ownMarker]
              );
              assert.equal(ownRes.rows.length, 1, `Missing own marker at iter ${i}`);

              const otherRes = await client.query<{ id: string }>(
                'SELECT id FROM atithi_v14.shift_messages WHERE id = $1',
                [otherMarker]
              );
              assert.equal(otherRes.rows.length, 0, `Cross-tenant read leak at iter ${i}`);

              // Confirm no rolled-back rows leaked into committed state
              const rbRes = await client.query<{ count: string }>(
                "SELECT count(*)::text AS count FROM atithi_v14.shift_messages WHERE shift_id LIKE 'SHF-ROLLBACK-%'"
              );
              assert.equal(Number(rbRes.rows[0]?.count ?? '0'), 0);
            }
          );
        }

        // Verify zero leftover app.tenant_id session state on the sole pooled connection after release
        const probe = await pool.connect();
        try {
          const leftover = await probe.query<{ tid: string | null }>(
            "SELECT current_setting('app.tenant_id', true) AS tid"
          );
          const val = leftover.rows[0]?.tid ?? '';
          assert.equal(
            val,
            '',
            `Leftover app.tenant_id ("${val}") leaked onto pooled connection after iter ${i}`
          );
        } finally {
          probe.release();
        }
      }

      assert.equal(forcedRollbacks, 10);
      assert.equal(crossTenantWritesBlocked, 10);
    } finally {
      await pool.end();
    }
  }
);

test(
  '[PG-08] P1-01: QR replay inside active withTenantTx does not abort enclosing transaction',
  { skip: skipReason },
  async () => {
    const pool = createPgPool({ connectionString: DATABASE_URL });
    try {
      const jti = `pg-p101-jti-${crypto.randomUUID()}`;
      const expiresAt = new Date(Date.now() + 5 * 60_000);
      const beforeId = crypto.randomUUID();
      const afterId = crypto.randomUUID();

      // Seed initial redemption
      const initial = await withTenantTx(
        pool,
        { tenantId: TENANT_A, role: 'app_runtime' },
        (client) =>
          redeemQrTokenAtomic(client, {
            tenantId: TENANT_A,
            jti,
            venueId: 'VENUE-P101',
            assignmentId: 'ASG-P101',
            expiresAt,
          })
      );
      assert.equal(initial.redeemed, true);

      // Perform write -> QR replay -> write in ONE transaction; both writes must commit cleanly
      await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
        await appendShiftMessage(client, {
          id: beforeId,
          tenantId: TENANT_A,
          shiftId: 'SHF-P101-COMPOSE',
          senderRole: 'WORKER',
          rawBody: 'Write before QR replay',
        });

        const replay = await redeemQrTokenAtomic(client, {
          tenantId: TENANT_A,
          jti,
          venueId: 'VENUE-P101',
          assignmentId: 'ASG-P101',
          expiresAt,
        });
        assert.deepEqual(replay, { redeemed: false, reason: 'REPLAY_DETECTED' });

        await appendShiftMessage(client, {
          id: afterId,
          tenantId: TENANT_A,
          shiftId: 'SHF-P101-COMPOSE',
          senderRole: 'WORKER',
          rawBody: 'Write after QR replay',
        });
      });

      const persisted = await withTenantTx(
        pool,
        { tenantId: TENANT_A, role: 'app_runtime' },
        async (client) => {
          const res = await client.query<{ id: string }>(
            'SELECT id FROM atithi_v14.shift_messages WHERE id = ANY($1::uuid[]) ORDER BY id',
            [[beforeId, afterId]]
          );
          return res.rows.map((r) => r.id);
        }
      );

      assert.equal(persisted.length, 2);
      assert.ok(persisted.includes(beforeId));
      assert.ok(persisted.includes(afterId));
    } finally {
      await pool.end();
    }
  }
);

