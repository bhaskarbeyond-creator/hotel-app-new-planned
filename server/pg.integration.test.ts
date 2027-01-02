import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { checkPgHealth, createPgPool, withTenantTx } from './db';
import {
  SPONSOR_PACK_10_PAISE,
  appendShiftMessage,
  claimNextPayoutBatch,
  completePayoutClaim,
  redeemQrTokenAtomic,
  reserveSponsorBudget,
} from './pgRepositories';
import type { AddressInfo } from 'node:net';
import type { PayoutProviderAdapter } from './payoutWorker';
import { createAtithiOpsServer } from './index';
import { PRODUCT_TOKEN_AUDIENCE, PRODUCT_TOKEN_TYPE, hashPassword } from './productApi';
import { createPgProductRepository } from './productPgRepository';

const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? '';
const TENANT_A = '11111111-aaaa-4bbb-8ccc-000000000001';
const TENANT_B = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const BOOKING_A = 'bbbbbbbb-aaaa-4ccc-8ddd-0000000000a1';
const WALLET_A = '55555555-aaaa-4bbb-8ccc-0000000000a1';
const WALLET_B = '55555555-aaaa-4bbb-8ccc-0000000000b2';
const WALLET_C_UNOWNED = '55555555-aaaa-4bbb-8ccc-0000000000c3';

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
    let releaseErr1: Error | undefined;
    let releaseErr2: Error | undefined;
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
      await client1.query('ROLLBACK').catch((rbErr) => {
        releaseErr1 = rbErr instanceof Error ? rbErr : new Error(String(rbErr));
        console.warn('[pg-integration] client1 ROLLBACK failed:', releaseErr1.message);
      });
      await client2.query('ROLLBACK').catch((rbErr) => {
        releaseErr2 = rbErr instanceof Error ? rbErr : new Error(String(rbErr));
        console.warn('[pg-integration] client2 ROLLBACK failed:', releaseErr2.message);
      });
      throw err;
    } finally {
      client1.release(releaseErr1);
      client2.release(releaseErr2);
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
        tierCode: 'TRIAL_STANDARD',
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
        tierCode: 'TRIAL_STANDARD',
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
          tierCode: 'PACK_10',
          amountPaise: SPONSOR_PACK_10_PAISE,
        })
    );
    assert.equal(conflictAmount.reserved, false);
    assert.equal(conflictAmount.reason, 'IDEMPOTENCY_CONFLICT');
    if (!conflictAmount.reserved && conflictAmount.reason === 'IDEMPOTENCY_CONFLICT') {
      assert.equal(conflictAmount.existing.amountPaise, 77_500);
    }

    // P1-01: Arbitrary unapproved amount MUST be rejected with INVALID_TIER_AMOUNT
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, (client) =>
          reserveSponsorBudget(client, {
            tenantId: TENANT_A,
            walletId: WALLET_A,
            idempotencyKey: `pg-bad-amt-${crypto.randomUUID()}`,
            trialHotelRef: 'TRIAL-HOTEL-PG-BAD',
            tierCode: 'TRIAL_STANDARD',
            amountPaise: 90_000,
          })
        ),
      /INVALID_TIER_AMOUNT/
    );

    // P2-02: Missing tierCode at repository layer MUST be rejected with INVALID_TIER_CODE
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, (client) =>
          reserveSponsorBudget(client, {
            tenantId: TENANT_A,
            walletId: WALLET_A,
            idempotencyKey: `pg-missing-tier-${crypto.randomUUID()}`,
            trialHotelRef: 'TRIAL-HOTEL-PG-NO-TIER',
            tierCode: undefined as unknown as 'TRIAL_STANDARD',
            amountPaise: 77_500,
          })
        ),
      /INVALID_TIER_CODE/
    );

    const conflictRef = await withTenantTx(
      pool,
      { tenantId: TENANT_A, role: 'app_runtime' },
      (client) =>
        reserveSponsorBudget(client, {
          tenantId: TENANT_A,
          walletId: WALLET_A,
          idempotencyKey: idemKey,
          trialHotelRef: 'TRIAL-HOTEL-OTHER',
          tierCode: 'TRIAL_STANDARD',
          amountPaise: 77_500,
        })
    );
    assert.equal(conflictRef.reserved, false);
    assert.equal(conflictRef.reason, 'IDEMPOTENCY_CONFLICT');

    // P1-01: Second distinct idempotency key for same TRIAL_STANDARD hotel MUST return TRIAL_ALREADY_REDEEMED (no debit)
    const duplicateTrial = await withTenantTx(
      pool,
      { tenantId: TENANT_A, role: 'app_runtime' },
      (client) =>
        reserveSponsorBudget(client, {
          tenantId: TENANT_A,
          walletId: WALLET_A,
          idempotencyKey: `pg-dup-trial-${crypto.randomUUID()}`,
          trialHotelRef: '  trial-hotel-pg-1  ',
          tierCode: 'TRIAL_STANDARD',
          amountPaise: 77_500,
        })
    );
    assert.equal(duplicateTrial.reserved, false);
    assert.equal(duplicateTrial.reason, 'TRIAL_ALREADY_REDEEMED');

    // P2-02 / P2-03: Mixed-hex uppercase UUID retry MUST genuinely differ from lowercase and return REPLAY_MATCHED
    assert.notEqual(WALLET_A, WALLET_A.toUpperCase());
    const retryUpperUuid = await withTenantTx(
      pool,
      { tenantId: TENANT_A, role: 'app_runtime' },
      (client) =>
        reserveSponsorBudget(client, {
          tenantId: TENANT_A,
          walletId: WALLET_A.toUpperCase(),
          idempotencyKey: idemKey,
          trialHotelRef: 'TRIAL-HOTEL-PG-1',
          tierCode: 'TRIAL_STANDARD',
          amountPaise: 77_500,
        })
    );
    assert.equal(retryUpperUuid.reserved, false);
    assert.equal(retryUpperUuid.reason, 'REPLAY_MATCHED');

    // P2-03: Different wallet UUID with same idempotencyKey MUST return IDEMPOTENCY_CONFLICT
    const conflictWallet = await withTenantTx(
      pool,
      { tenantId: TENANT_A, role: 'app_runtime' },
      (client) =>
        reserveSponsorBudget(client, {
          tenantId: TENANT_A,
          walletId: '55555555-5555-4555-8555-555555555599',
          idempotencyKey: idemKey,
          trialHotelRef: 'TRIAL-HOTEL-PG-1',
          tierCode: 'TRIAL_STANDARD',
          amountPaise: 77_500,
        })
    );
    assert.equal(conflictWallet.reserved, false);
    assert.equal(conflictWallet.reason, 'IDEMPOTENCY_CONFLICT');

    const after = await readReserved();
    assert.equal(after - before, 77_500);

    // P2-01: Mixed-case padded historical trial_hotel_ref row MUST return REPLAY_MATCHED on retry
    const mixedKey = `pg-mixed-hist-${crypto.randomUUID()}`;
    await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
      await client.query(
        `INSERT INTO atithi_v14.sponsor_budget_reservations
           (tenant_id, id, wallet_id, idempotency_key, trial_hotel_ref, amount_paise)
         VALUES ($1, $2, $3, $4, '  Trial-Mixed-Pg  ', 77500)`,
        [TENANT_A, crypto.randomUUID(), WALLET_A, mixedKey]
      );
    });
    const mixedReplay = await withTenantTx(
      pool,
      { tenantId: TENANT_A, role: 'app_runtime' },
      (client) =>
        reserveSponsorBudget(client, {
          tenantId: TENANT_A,
          walletId: WALLET_A,
          idempotencyKey: mixedKey,
          trialHotelRef: 'TRIAL-MIXED-PG',
          tierCode: 'TRIAL_STANDARD',
          amountPaise: 77_500,
        })
    );
    assert.equal(mixedReplay.reserved, false);
    assert.equal(mixedReplay.reason, 'REPLAY_MATCHED');

    const mixedDup = await withTenantTx(
      pool,
      { tenantId: TENANT_A, role: 'app_runtime' },
      (client) =>
        reserveSponsorBudget(client, {
          tenantId: TENANT_A,
          walletId: WALLET_A,
          idempotencyKey: `pg-mixed-dup-${crypto.randomUUID()}`,
          trialHotelRef: 'TRIAL-MIXED-PG',
          tierCode: 'TRIAL_STANDARD',
          amountPaise: 77_500,
        })
    );
    assert.equal(mixedDup.reserved, false);
    assert.equal(mixedDup.reason, 'TRIAL_ALREADY_REDEEMED');

    const afterMixed = await readReserved();
    assert.equal(afterMixed - after, 77_500);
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

// Durable product users + real /api/v1/auth/login sessions for live-HTTP suites (no stateless tokens).
async function provisionDurableUsers(
  pool: ReturnType<typeof createPgPool>,
  tenantId: string,
  keys: ReadonlyArray<{ key: string; role: 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN' }>
): Promise<Map<string, { id: string; email: string; password: string }>> {
  const suffix = crypto.randomUUID().slice(0, 8);
  const out = new Map<string, { id: string; email: string; password: string }>();
  await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client) => {
    for (const { key, role } of keys) {
      const id = crypto.randomUUID();
      const email = `${key}-${suffix}@test.local`;
      const password = `PgDurable!${id}`;
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
         VALUES ($1, $2, $3, $4, $5, NULL, $6)`,
        [tenantId, id, email, role, key, hashPassword(password)]
      );
      out.set(key, { id, email, password });
    }
  });
  return out;
}

async function durableLogin(
  base: string,
  ident: { email: string; password: string },
  tenantId: string
): Promise<string> {
  const r = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: ident.email, password: ident.password, tenantId }),
  });
  const body = (await r.json()) as { token?: string; error?: string };
  if (r.status !== 200 || !body.token) throw new Error(`DURABLE_LOGIN_FAILED ${r.status} ${body.error ?? ''}`);
  return body.token;
}

test(
  '[PG-09] V14.25.1 Stage 4B: Live HTTP -> PG16 routes enforce RBAC, unified QR replay, shift/wallet auth, forced auth.sub, bounds, and payout lease reclaim',
  { skip: skipReason },
  async () => {
    const { createAtithiOpsServer } = await import('./index');
    const { mintBoundGateQrToken } = await import('../src/domain/geoLocation');
    const typeAddressInfo = (addr: unknown) => addr as { port: number };

    const sessionSecret = 'ci_stage4b_session_secret_32chars_ok';
    const qrSigningSecret = 'ci_stage4b_qr_secret_32chars_ok';
    const internalApiToken = 'ci_stage4b_internal_token_ok';
    const productSessionSecret = 'ci_stage4b_product_session_secret_32chars_ok';
    const pool = createPgPool({ connectionString: DATABASE_URL });
    const productRepository = createPgProductRepository(pool, { role: 'app_runtime' });
    const identities = await provisionDurableUsers(pool, TENANT_A, [
      { key: 'usr_buyer', role: 'BUYER' },
      { key: 'usr_buyer_a', role: 'BUYER' },
      { key: 'usr_buyer_b', role: 'BUYER' },
      { key: 'usr_agency', role: 'AGENCY' },
      { key: 'usr_worker', role: 'WORKER' },
      { key: 'usr_worker_a', role: 'WORKER' },
      { key: 'usr_unassigned', role: 'WORKER' },
      { key: 'usr_admin', role: 'ADMIN' },
      { key: 'usr_system', role: 'ADMIN' },
      { key: 'usr_recovery', role: 'ADMIN' },
      { key: 'usr_sweeper', role: 'ADMIN' },
      { key: 'usr_finisher', role: 'ADMIN' },
    ]);
    const uid = (key: string): string => {
      const ident = identities.get(key);
      if (!ident) throw new Error(`UNKNOWN_DURABLE_IDENTITY ${key}`);
      return ident.id;
    };
    // Fixture wiring only (app_runtime has no UPDATE on sponsor_budget_wallets): point seeded wallet
    // owners at the provisioned product users via the owner role; product requests stay on app_runtime.
    const fixtureOwnerUrl = process.env.MIGRATION_DATABASE_URL;
    if (!fixtureOwnerUrl) throw new Error('MIGRATION_DATABASE_URL_REQUIRED_FOR_FIXTURE_WIRING');
    const fixturePool = createPgPool({ connectionString: fixtureOwnerUrl });
    try {
      await fixturePool.query(
        'UPDATE atithi_v14.sponsor_budget_wallets SET owner_user_id = $3 WHERE tenant_id = $1 AND id = $2',
        [TENANT_A, WALLET_A, uid('usr_buyer_a')]
      );
      await fixturePool.query(
        'UPDATE atithi_v14.sponsor_budget_wallets SET owner_user_id = $3 WHERE tenant_id = $1 AND id = $2',
        [TENANT_A, WALLET_B, uid('usr_buyer_b')]
      );
    } finally {
      await fixturePool.end();
    }
    await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
      await client.query(
        'INSERT INTO atithi_v14.assignments (tenant_id, id, booking_id, worker_code, seat, seats, starts_at, ends_at, status, worker_fee_paise) ' +
          "SELECT b.tenant_id, $2, b.id, $4, 2, b.seats, b.starts_at, b.ends_at, 'ACTIVE', 0 FROM atithi_v14.bookings b WHERE b.tenant_id = $1 AND b.id = $3",
        [TENANT_A, crypto.randomUUID(), BOOKING_A, uid('usr_worker_a')]
      );
    });
    const server = createAtithiOpsServer({
      pgPool: pool,
      sessionSecret,
      productSessionSecret,
      productRepository,
      qrSigningSecret,
      internalApiToken,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = typeAddressInfo(server.address());
    const base = `http://127.0.0.1:${port}`;

    const tokens = new Map<string, string>();
    for (const [key, ident] of identities) {
      tokens.set(key, await durableLogin(base, ident, TENANT_A));
    }
    const bearer = (
      _tenantId: string,
      role: 'BUYER' | 'AGENCY' | 'WORKER' | 'ADMIN',
      sub = `usr_${role.toLowerCase()}`
    ) => {
      const token = tokens.get(sub);
      if (!token) throw new Error(`NO_DURABLE_TOKEN ${sub} ${role}`);
      return { 'content-type': 'application/json', authorization: `Bearer ${token}` };
    };

    try {
      // 1. Unauthenticated requests -> 401 on all 4 live PG16 routes
      for (const path of [
        '/api/qr/redeem',
        '/api/payouts/claim',
        '/api/chat/messages',
        '/api/sponsor/reservations',
      ]) {
        const res = await fetch(`${base}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-tenant-id': TENANT_A },
          body: '{}',
        });
        assert.equal(res.status, 401, `Expected 401 unauthenticated on ${path}`);
      }

      // 2. Wrong-role RBAC denials -> 403
      assert.equal(
        (
          await fetch(`${base}/api/qr/redeem`, {
            method: 'POST',
            headers: bearer(TENANT_A, 'WORKER'),
            body: '{}',
          })
        ).status,
        403
      );
      assert.equal(
        (
          await fetch(`${base}/api/payouts/claim`, {
            method: 'POST',
            headers: bearer(TENANT_A, 'BUYER'),
            body: JSON.stringify({ limit: 1 }),
          })
        ).status,
        403
      );
      assert.equal(
        (
          await fetch(`${base}/api/sponsor/reservations`, {
            method: 'POST',
            headers: bearer(TENANT_A, 'AGENCY'),
            body: '{}',
          })
        ).status,
        403
      );

      // 3. P1-02: Shift authorization & forced sender identity from auth.sub
      const missingShiftRes = await fetch(`${base}/api/chat/messages`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'WORKER', 'usr_worker_a'),
        body: JSON.stringify({
          shiftId: 'bbbbbbbb-aaaa-4ccc-8ddd-000000000999',
          body: 'Should fail 404',
        }),
      });
      assert.equal(missingShiftRes.status, 404);
      assert.equal(((await missingShiftRes.json()) as { error: string }).error, 'SHIFT_NOT_FOUND');

      const unauthWorkerRes = await fetch(`${base}/api/chat/messages`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'WORKER', 'usr_unassigned'),
        body: JSON.stringify({
          shiftId: BOOKING_A,
          body: 'Unauthorized same-tenant worker',
        }),
      });
      assert.equal(unauthWorkerRes.status, 403);
      assert.equal(((await unauthWorkerRes.json()) as { error: string }).error, 'SHIFT_FORBIDDEN');

      const chatRes = await fetch(`${base}/api/chat/messages`, {
        method: 'POST',
        headers: {
          ...bearer(TENANT_A, 'WORKER', 'usr_worker_a'),
          'x-tenant-id': TENANT_B,
        },
        body: JSON.stringify({
          tenantId: TENANT_B,
          senderId: 'usr_spoofed_admin',
          senderRole: 'ADMIN',
          shiftId: BOOKING_A.toUpperCase(),
          body: 'Ping me on +91 98765 43210 or mail leak@example.com',
          leak_blocked: false,
          leakBlocked: false,
        }),
      });
      assert.equal(chatRes.status, 201);
      const chatJson = (await chatRes.json()) as {
        senderId: string;
        senderRole: string;
        message: {
          id: string;
          tenantId: string;
          shiftId: string;
          senderRole: string;
          senderId: string | null;
          bodySanitized: string;
        };
        leakBlocked: boolean;
        leakCodes: string[];
      };
      assert.equal(chatJson.senderId, uid('usr_worker_a'), 'Must derive senderId from verified session');
      assert.equal(chatJson.senderRole, 'WORKER', 'Must derive senderRole from verified session');
      assert.equal(chatJson.message.tenantId, TENANT_A, 'Must ignore spoofed x-tenant-id / body tenantId');
      assert.equal(chatJson.message.senderRole, 'WORKER', 'P2-02: sender_role must store pure role only');
      assert.equal(chatJson.message.senderId, uid('usr_worker_a'), 'P2-02: sender_id column must store auth.sub');
      assert.equal(chatJson.message.shiftId, BOOKING_A.toLowerCase(), 'P2-03: shift_id must be canonical lowercase');
      assert.equal(chatJson.leakBlocked, true, 'Must ignore spoofed leak_blocked=false');
      assert.ok(chatJson.leakCodes.includes('PHONE_NUMBER_LEAK'));
      assert.equal(chatJson.message.bodySanitized.includes('98765'), false);

      // Verify Tenant B cannot read Tenant A's message
      const visibleToB = await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        const res = await client.query<{ id: string }>(
          'SELECT id FROM atithi_v14.shift_messages WHERE id = $1',
          [chatJson.message.id]
        );
        return res.rows;
      });
      assert.equal(visibleToB.length, 0);

      // 4. P1-01: Authoritative owner_user_id (ignores spoofed wallet labels!) + server-bound pricing tiers
      const foreignWalletRes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_B, // label says [owner:usr_buyer_a], owner_user_id is usr_buyer_b -> MUST 403!
          idempotencyKey: `http-4b-unauth-${crypto.randomUUID()}`,
          trialHotelRef: 'TRIAL-UNAUTH',
          amountPaise: 77_500,
        }),
      });
      assert.equal(foreignWalletRes.status, 403);
      assert.equal(((await foreignWalletRes.json()) as { error: string }).error, 'WALLET_FORBIDDEN');

      const unownedWalletRes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_C_UNOWNED, // label says [owner:usr_buyer_a], owner_user_id is NULL -> MUST 403!
          idempotencyKey: `http-4b-unowned-${crypto.randomUUID()}`,
          trialHotelRef: 'TRIAL-UNOWNED',
          amountPaise: 77_500,
        }),
      });
      assert.equal(unownedWalletRes.status, 403);
      assert.equal(((await unownedWalletRes.json()) as { error: string }).error, 'WALLET_FORBIDDEN');

      const missingWalletRes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: '55555555-aaaa-4bbb-8ccc-000000000999',
          idempotencyKey: `http-4b-miss-${crypto.randomUUID()}`,
          trialHotelRef: 'TRIAL-MISS',
          amountPaise: 77_500,
        }),
      });
      assert.equal(missingWalletRes.status, 404);
      assert.equal(((await missingWalletRes.json()) as { error: string }).error, 'WALLET_NOT_FOUND');

      for (const badPayload of [
        { amountPaise: 90_000 },
        { amountPaise: 10_000_001 },
        { tierCode: 'TRIAL_STANDARD', amountPaise: SPONSOR_PACK_10_PAISE },
        { tierCode: 'PACK_10', amountPaise: 77_500 },
      ]) {
        const badAmtRes = await fetch(`${base}/api/sponsor/reservations`, {
          method: 'POST',
          headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
          body: JSON.stringify({
            walletId: WALLET_A,
            idempotencyKey: `http-4b-badamt-${crypto.randomUUID()}`,
            trialHotelRef: 'TRIAL-BAD-AMT',
            ...badPayload,
          }),
        });
        assert.equal(badAmtRes.status, 400, `Expected 400 for ${JSON.stringify(badPayload)}`);
        assert.equal(((await badAmtRes.json()) as { error: string }).error, 'INVALID_TIER_AMOUNT');
      }

      // Short trialHotelRef (< 4 chars) for TRIAL_STANDARD -> 400 INVALID_TRIAL_HOTEL_REF
      const shortRefRes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_A,
          idempotencyKey: `http-4b-shortref-${crypto.randomUUID()}`,
          tierCode: 'TRIAL_STANDARD',
          trialHotelRef: 'AB',
        }),
      });
      assert.equal(shortRefRes.status, 400);
      assert.equal(((await shortRefRes.json()) as { error: string }).error, 'INVALID_TRIAL_HOTEL_REF');

      // Server-authoritative tier price derivation: omitting amountPaise with tierCode PACK_10 stores 449000
      const packRes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_A,
          idempotencyKey: `http-4b-pack10-${crypto.randomUUID()}`,
          tierCode: 'PACK_10',
          trialHotelRef: 'pack-hotel-01',
        }),
      });
      assert.equal(packRes.status, 201);
      const packJson = (await packRes.json()) as { reservation: { amountPaise: number; trialHotelRef: string } };
      assert.equal(packJson.reservation.amountPaise, SPONSOR_PACK_10_PAISE);
      assert.equal(packJson.reservation.trialHotelRef, 'PACK-HOTEL-01');

      const idemKey = `http-4b-idem-${crypto.randomUUID()}`;
      const createRes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_A,
          idempotencyKey: idemKey,
          trialHotelRef: 'TRIAL-HTTP-4B',
          amountPaise: 77_500,
        }),
      });
      assert.equal(createRes.status, 201);

      const replayRes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_A.toUpperCase(),
          idempotencyKey: idemKey,
          trialHotelRef: 'TRIAL-HTTP-4B',
          amountPaise: 77_500,
        }),
      });
      assert.equal(replayRes.status, 200);
      assert.equal(((await replayRes.json()) as { reason: string }).reason, 'REPLAY_MATCHED');

      const conflictRes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_A,
          idempotencyKey: idemKey,
          trialHotelRef: 'TRIAL-HTTP-4B',
          tierCode: 'PACK_10',
          amountPaise: SPONSOR_PACK_10_PAISE,
        }),
      });
      assert.equal(conflictRes.status, 409);
      assert.equal(((await conflictRes.json()) as { reason: string }).reason, 'IDEMPOTENCY_CONFLICT');

      // P1-01: Distinct idempotencyKey for the same TRIAL_STANDARD hotel MUST return 409 TRIAL_ALREADY_REDEEMED with zero wallet debit
      const readWalletAReserved = async (): Promise<number> =>
        withTenantTx(pool, { tenantId: TENANT_A }, async (client) => {
          const r = await client.query<{ reserved_paise: string }>(
            'SELECT reserved_paise FROM atithi_v14.sponsor_budget_wallets WHERE tenant_id = $1 AND id = $2',
            [TENANT_A, WALLET_A]
          );
          return Number(r.rows[0].reserved_paise);
        });
      const reservedBeforeDupTrial = await readWalletAReserved();
      const dupTrialRes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_A,
          idempotencyKey: `http-4b-dup-trial-${crypto.randomUUID()}`,
          trialHotelRef: '  trial-http-4b  ',
          tierCode: 'TRIAL_STANDARD',
        }),
      });
      assert.equal(dupTrialRes.status, 409);
      assert.equal(((await dupTrialRes.json()) as { error: string }).error, 'TRIAL_ALREADY_REDEEMED');
      assert.equal(await readWalletAReserved(), reservedBeforeDupTrial, 'TRIAL_ALREADY_REDEEMED must not debit wallet');

      // P2-01: Mixed-case historical trial_hotel_ref row returns 200 REPLAY_MATCHED over HTTP
      const mixedHttpKey = `http-4b-mixed-${crypto.randomUUID()}`;
      await withTenantTx(pool, { tenantId: TENANT_A }, async (client) => {
        await client.query(
          `INSERT INTO atithi_v14.sponsor_budget_reservations
             (tenant_id, id, wallet_id, idempotency_key, trial_hotel_ref, amount_paise)
           VALUES ($1, $2, $3, $4, '  Trial-Mixed-Http  ', 77500)`,
          [TENANT_A, crypto.randomUUID(), WALLET_A, mixedHttpKey]
        );
      });
      const mixedHttpReplay = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_A,
          idempotencyKey: mixedHttpKey,
          trialHotelRef: 'TRIAL-MIXED-HTTP',
          tierCode: 'TRIAL_STANDARD',
        }),
      });
      assert.equal(mixedHttpReplay.status, 200);
      assert.equal(((await mixedHttpReplay.json()) as { reason: string }).reason, 'REPLAY_MATCHED');

      // V14.25.3.3 P1-01: TRIAL_STANDARD (Key A) -> PACK_10 (Key B, same hotel) -> Retry Key A MUST return 200 REPLAY_MATCHED
      const hotelXRef = 'HOTEL X CANON';
      const keyATrial = `http-4b-hx-trial-${crypto.randomUUID()}`;
      const keyBPack = `http-4b-hx-pack-${crypto.randomUUID()}`;
      assert.equal(
        (
          await fetch(`${base}/api/sponsor/reservations`, {
            method: 'POST',
            headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
            body: JSON.stringify({
              walletId: WALLET_A,
              idempotencyKey: keyATrial,
              trialHotelRef: hotelXRef,
              tierCode: 'TRIAL_STANDARD',
            }),
          })
        ).status,
        201
      );
      assert.equal(
        (
          await fetch(`${base}/api/sponsor/reservations`, {
            method: 'POST',
            headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
            body: JSON.stringify({
              walletId: WALLET_A,
              idempotencyKey: keyBPack,
              trialHotelRef: hotelXRef,
              tierCode: 'PACK_10',
            }),
          })
        ).status,
        201
      );
      const retryKeyARes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_A,
          idempotencyKey: keyATrial,
          trialHotelRef: hotelXRef,
          tierCode: 'TRIAL_STANDARD',
        }),
      });
      assert.equal(retryKeyARes.status, 200, 'Retry of Key A after PACK_10 MUST return 200 REPLAY_MATCHED, not 409');
      assert.equal(((await retryKeyARes.json()) as { reason: string }).reason, 'REPLAY_MATCHED');

      // V14.25.3.3 P2-01: Tab/newline/multi-space padded historical row matches canonical replay & blocks distinct trial
      const tabHistKey = `http-4b-tab-${crypto.randomUUID()}`;
      await withTenantTx(pool, { tenantId: TENANT_A }, async (client) => {
        await client.query(
          `INSERT INTO atithi_v14.sponsor_budget_reservations
             (tenant_id, id, wallet_id, idempotency_key, trial_hotel_ref, amount_paise)
           VALUES ($1, $2, $3, $4, E'\\tHotel  Tab\\n', 77500)`,
          [TENANT_A, crypto.randomUUID(), WALLET_A, tabHistKey]
        );
      });
      const tabReplayRes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_A,
          idempotencyKey: tabHistKey,
          trialHotelRef: 'HOTEL TAB',
          tierCode: 'TRIAL_STANDARD',
        }),
      });
      assert.equal(tabReplayRes.status, 200);
      assert.equal(((await tabReplayRes.json()) as { reason: string }).reason, 'REPLAY_MATCHED');
      const tabDupTrialRes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_A,
          idempotencyKey: `http-4b-tab-dup-${crypto.randomUUID()}`,
          trialHotelRef: '\tHotel\u00A0\uFEFFTab\n',
          tierCode: 'TRIAL_STANDARD',
        }),
      });
      assert.equal(tabDupTrialRes.status, 409);
      assert.equal(((await tabDupTrialRes.json()) as { error: string }).error, 'TRIAL_ALREADY_REDEEMED');

      // V14.25.3.4 P2-01: Historical DB row containing U+2007 (Figure Space) & U+202F (Narrow NBSP)
      const unicodeHistKey = `http-4b-uniws-${crypto.randomUUID()}`;
      await withTenantTx(pool, { tenantId: TENANT_A }, async (client) => {
        await client.query(
          `INSERT INTO atithi_v14.sponsor_budget_reservations
             (tenant_id, id, wallet_id, idempotency_key, trial_hotel_ref, amount_paise)
           VALUES ($1, $2, $3, $4, $5, 77500)`,
          [TENANT_A, crypto.randomUUID(), WALLET_A, unicodeHistKey, 'HOTEL\u2007X\u202F01']
        );
      });
      const uniReplayRes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_A,
          idempotencyKey: unicodeHistKey,
          trialHotelRef: 'HOTEL X 01',
          tierCode: 'TRIAL_STANDARD',
        }),
      });
      assert.equal(uniReplayRes.status, 200);
      assert.equal(((await uniReplayRes.json()) as { reason: string }).reason, 'REPLAY_MATCHED');
      const uniDupTrialRes = await fetch(`${base}/api/sponsor/reservations`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'BUYER', 'usr_buyer_a'),
        body: JSON.stringify({
          walletId: WALLET_A,
          idempotencyKey: `http-4b-uniws-dup-${crypto.randomUUID()}`,
          trialHotelRef: 'HOTEL X 01',
          tierCode: 'TRIAL_STANDARD',
        }),
      });
      assert.equal(uniDupTrialRes.status, 409);
      assert.equal(((await uniDupTrialRes.json()) as { error: string }).error, 'TRIAL_ALREADY_REDEEMED');

      // 5. P1-01: Unified QR replay across /api/qr/redeem <-> /api/qr/verify (both directions -> 409)
      const legacyHeaders = {
        'content-type': 'application/json',
        authorization: `Bearer ${internalApiToken}`,
        'x-tenant-id': TENANT_A,
      };
      const jtiA = `http-4b-jti-a-${crypto.randomUUID()}`;
      const qrTokenA = mintBoundGateQrToken({
        tenantId: TENANT_A,
        venueId: 'VENUE-4B',
        assignmentId: 'ASG-4B',
        jti: jtiA,
        nowMs: Date.now(),
        secret: qrSigningSecret,
        ttlMs: 120_000,
      });
      assert.equal(
        (
          await fetch(`${base}/api/qr/redeem`, {
            method: 'POST',
            headers: bearer(TENANT_A, 'AGENCY'),
            body: JSON.stringify({ token: qrTokenA, venueId: 'VENUE-4B', assignmentId: 'ASG-4B' }),
          })
        ).status,
        200
      );
      const crossVerify = await fetch(`${base}/api/qr/verify`, {
        method: 'POST',
        headers: legacyHeaders,
        body: JSON.stringify({ token: qrTokenA, venueId: 'VENUE-4B', assignmentId: 'ASG-4B' }),
      });
      assert.equal(crossVerify.status, 409, 'redeem MUST block legacy /api/qr/verify');
      assert.equal(((await crossVerify.json()) as { error: string }).error, 'QR_TOKEN_REPLAYED');

      const jtiB = `http-4b-jti-b-${crypto.randomUUID()}`;
      const qrTokenB = mintBoundGateQrToken({
        tenantId: TENANT_A,
        venueId: 'VENUE-4B',
        assignmentId: 'ASG-4B',
        jti: jtiB,
        nowMs: Date.now(),
        secret: qrSigningSecret,
        ttlMs: 120_000,
      });
      const verifyFirst = await fetch(`${base}/api/qr/verify`, {
        method: 'POST',
        headers: legacyHeaders,
        body: JSON.stringify({ token: qrTokenB, venueId: 'VENUE-4B', assignmentId: 'ASG-4B' }),
      });
      assert.equal(verifyFirst.status, 200);
      assert.equal(
        ((await verifyFirst.json()) as { replayStore: string }).replayStore,
        'PG16_QR_TOKEN_REDEMPTIONS'
      );
      const crossRedeem = await fetch(`${base}/api/qr/redeem`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'AGENCY'),
        body: JSON.stringify({ token: qrTokenB, venueId: 'VENUE-4B', assignmentId: 'ASG-4B' }),
      });
      assert.equal(crossRedeem.status, 409, 'legacy /api/qr/verify MUST block /api/qr/redeem');

      // 6. P1-02 / P2-04: Payout claim fencing (claim_owner, claim_generation, lease_expires_at), last_error preservation, and DEAD_LETTER on final attempt expiry
      const payoutId = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: TENANT_A }, async (client) => {
        await client.query(
          `INSERT INTO atithi_v14.payout_outbox (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts, last_error)
           VALUES ($1, $2, $3, 45000, 'UPI', 'PENDING', 0, 2, 'PRIOR_GATEWAY_TIMEOUT')`,
          [TENANT_A, payoutId, `http-4b-po-${payoutId}`]
        );
      });
      const claimRes = await fetch(`${base}/api/payouts/claim`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'ADMIN', 'usr_system'),
        body: JSON.stringify({ limit: 10 }),
      });
      assert.equal(claimRes.status, 200);
      const claimJson = (await claimRes.json()) as {
        claimed: Array<{
          id: string;
          status: string;
          attempts: number;
          claimOwner: string;
          claimGeneration: number;
          lastError: string | null;
          claimedAt: string;
          leaseExpiresAt: string;
        }>;
        count: number;
      };
      const claimedRow = claimJson.claimed.find((r) => r.id === payoutId);
      assert.ok(claimedRow);
      assert.equal(claimedRow.status, 'DISPATCHING');
      assert.equal(claimedRow.claimOwner, uid('usr_system'));
      assert.equal(claimedRow.claimGeneration, 1);
      assert.equal(claimedRow.lastError, 'PRIOR_GATEWAY_TIMEOUT', 'Must preserve last_error on claim');
      assert.ok(claimedRow.claimedAt);
      assert.ok(claimedRow.leaseExpiresAt);

      // Force lease expiry then reclaim attempt 2/2 via reclaimExpired: true
      await withTenantTx(pool, { tenantId: TENANT_A }, async (client) => {
        await client.query(
          `UPDATE atithi_v14.payout_outbox
           SET lease_expires_at = now() - interval '1 minute',
               next_attempt_at = now() - interval '1 minute'
           WHERE tenant_id = $1 AND id = $2`,
          [TENANT_A, payoutId]
        );
      });
      const reclaimRes = await fetch(`${base}/api/payouts/claim`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'ADMIN', 'usr_recovery'),
        body: JSON.stringify({ limit: 10, reclaimExpired: true, leaseSeconds: 120 }),
      });
      assert.equal(reclaimRes.status, 200);
      const reclaimJson = (await reclaimRes.json()) as {
        mode: string;
        claimed: Array<{
          id: string;
          attempts: number;
          claimOwner: string;
          claimGeneration: number;
          lastError: string | null;
        }>;
      };
      assert.equal(reclaimJson.mode, 'RECLAIM_EXPIRED');
      const reclaimedRow = reclaimJson.claimed.find((r) => r.id === payoutId);
      assert.ok(reclaimedRow, 'Expected expired DISPATCHING lease to be reclaimed');
      assert.equal(reclaimedRow.attempts, 2);
      assert.equal(reclaimedRow.claimOwner, uid('usr_recovery'));
      assert.equal(reclaimedRow.claimGeneration, 2);
      assert.equal(reclaimedRow.lastError, 'PRIOR_GATEWAY_TIMEOUT', 'Must preserve last_error on reclaim');

      // Stale dispatcher (generation 1 / old owner) MUST return LEASE_EXPIRED_OR_STALE
      const staleCompleted = await withTenantTx(pool, { tenantId: TENANT_A }, (client) =>
        completePayoutClaim(client, payoutId, 1, uid('usr_system'), 'SBIN241226STALE1')
      );
      assert.deepEqual(staleCompleted, { completed: false, reason: 'LEASE_EXPIRED_OR_STALE' });

      // Missing/invalid UTR MUST reject explicitly (never synthesizes 'UTR...')
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_A }, (client) =>
            completePayoutClaim(client, payoutId, 2, uid('usr_recovery'), '')
          ),
        /INVALID_PROVIDER_UTR/
      );

      // Expire lease BEFORE calling completePayoutClaim -> MUST reject expired lease!
      await withTenantTx(pool, { tenantId: TENANT_A }, async (client) => {
        await client.query(
          `UPDATE atithi_v14.payout_outbox
           SET lease_expires_at = now() - interval '1 minute',
               next_attempt_at = now() - interval '1 minute'
           WHERE tenant_id = $1 AND id = $2`,
          [TENANT_A, payoutId]
        );
      });
      const expiredComplete = await withTenantTx(pool, { tenantId: TENANT_A }, (client) =>
        completePayoutClaim(client, payoutId, 2, uid('usr_recovery'), 'SBIN241226EXP001')
      );
      assert.deepEqual(expiredComplete, { completed: false, reason: 'LEASE_EXPIRED_OR_STALE' });

      // Reclaim sweep on exhausted expired DISPATCHING row MUST report separate deadLetteredCount & deadLetteredIds
      const deadLetterRes = await fetch(`${base}/api/payouts/claim`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'ADMIN', 'usr_sweeper'),
        body: JSON.stringify({ limit: 10, reclaimExpired: true, leaseSeconds: 120 }),
      });
      assert.equal(deadLetterRes.status, 200);
      const deadLetterJson = (await deadLetterRes.json()) as {
        mode: string;
        reclaimedCount: number;
        deadLetteredCount: number;
        deadLetteredIds: string[];
      };
      assert.equal(deadLetterJson.mode, 'RECLAIM_EXPIRED');
      assert.ok(deadLetterJson.deadLetteredCount >= 1);
      assert.ok(deadLetterJson.deadLetteredIds.includes(payoutId));

      const deadRow = await withTenantTx(pool, { tenantId: TENANT_A }, async (client) => {
        const res = await client.query<{
          status: string;
          lease_expires_at: Date | null;
          claim_owner: string | null;
          claim_generation: number;
          last_error: string | null;
        }>(
          `SELECT status, lease_expires_at, claim_owner, claim_generation, last_error
           FROM atithi_v14.payout_outbox
           WHERE tenant_id = $1 AND id = $2`,
          [TENANT_A, payoutId]
        );
        return res.rows[0];
      });
      assert.ok(deadRow);
      assert.equal(deadRow.status, 'DEAD_LETTER', 'Exhausted expired DISPATCHING row MUST transition to DEAD_LETTER');
      assert.equal(deadRow.lease_expires_at, null);
      assert.equal(deadRow.claim_owner, null);
      assert.equal(deadRow.claim_generation, 3);
      assert.ok(deadRow.last_error?.includes('PRIOR_GATEWAY_TIMEOUT'));
      assert.ok(deadRow.last_error?.includes('LEASE_EXPIRED_MAX_ATTEMPTS'));

      // Separate 5/5 exhausted payout also transitions cleanly and reports in deadLetteredIds
      const fiveOfFiveId = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: TENANT_A }, async (client) => {
        await client.query(
          `INSERT INTO atithi_v14.payout_outbox
             (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts, claim_owner, claim_generation, lease_expires_at, next_attempt_at, last_dispatched_at, created_at)
           VALUES ($1, $2, $3, 45000, 'UPI', 'DISPATCHING', 5, 5, 'usr_stuck', 5, now() - interval '2 minutes', now() - interval '2 minutes', now() - interval '10 minutes', now() - interval '15 minutes')`,
          [TENANT_A, fiveOfFiveId, `http-4b-5of5-${fiveOfFiveId}`]
        );
      });
      const fiveSweep = await fetch(`${base}/api/payouts/claim`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'ADMIN', 'usr_sweeper'),
        body: JSON.stringify({ limit: 10, reclaimExpired: true }),
      });
      assert.equal(fiveSweep.status, 200);
      const fiveJson = (await fiveSweep.json()) as { deadLetteredCount: number; deadLetteredIds: string[] };
      assert.ok(fiveJson.deadLetteredCount >= 1);
      assert.ok(fiveJson.deadLetteredIds.includes(fiveOfFiveId));

      // Genuine UTR + unexpired lease succeeds and stores exact normalized UTR
      const successPayoutId = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: TENANT_A }, async (client) => {
        await client.query(
          `INSERT INTO atithi_v14.payout_outbox (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts)
           VALUES ($1, $2, $3, 45000, 'UPI', 'PENDING', 0, 5)`,
          [TENANT_A, successPayoutId, `http-4b-ok-${successPayoutId}`]
        );
      });
      const okClaimRes = await fetch(`${base}/api/payouts/claim`, {
        method: 'POST',
        headers: bearer(TENANT_A, 'ADMIN', 'usr_finisher'),
        body: JSON.stringify({ limit: 10 }),
      });
      assert.equal(okClaimRes.status, 200);
      const okClaimJson = (await okClaimRes.json()) as {
        claimed: Array<{ id: string; claimGeneration: number; claimOwner: string }>;
      };
      const okClaim = okClaimJson.claimed.find((r) => r.id === successPayoutId);
      assert.ok(okClaim);
      const okDone = await withTenantTx(pool, { tenantId: TENANT_A }, (client) =>
        completePayoutClaim(client, successPayoutId, okClaim.claimGeneration, okClaim.claimOwner, 'sbin241226ok999')
      );
      assert.deepEqual(okDone, { completed: true });
      const settledRow = await withTenantTx(pool, { tenantId: TENANT_A }, async (client) => {
        const r = await client.query<{ status: string; provider_utr: string | null }>(
          'SELECT status, provider_utr FROM atithi_v14.payout_outbox WHERE tenant_id = $1 AND id = $2',
          [TENANT_A, successPayoutId]
        );
        return r.rows[0];
      });
      assert.equal(settledRow.status, 'SUCCEEDED');
      assert.equal(settledRow.provider_utr, 'SBIN241226OK999');

      // Completing a dead-lettered row MUST return LEASE_EXPIRED_OR_STALE
      const deadComplete = await withTenantTx(pool, { tenantId: TENANT_A }, (client) =>
        completePayoutClaim(client, payoutId, 2, uid('usr_recovery'), 'SBIN241226DEAD01')
      );
      assert.deepEqual(deadComplete, { completed: false, reason: 'LEASE_EXPIRED_OR_STALE' });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
    }
  }
);

test(
  '[PG-10] V14.26 Stage 4C: fenced payout worker cycle, stale worker rejection, webhook replay/tamper guard, and GET /api/payouts/reconcile',
  { skip: skipReason },
  async () => {
    const { createAtithiOpsServer } = await import('./index');
    const { runPayoutDispatchCycle } = await import('./payoutWorker');

    const sessionSecret = 'ci-stage4c-session-secret-at-least-32-chars!!';
    const productSessionSecret = 'ci-stage4c-product-session-secret-at-least-32!!';
    const webhookSecret = 'ci-stage4c-razorpay-webhook-secret';
    const pool = createPgPool({ connectionString: DATABASE_URL });
    const productRepository = createPgProductRepository(pool, { role: 'app_runtime' });
    const identities = await provisionDurableUsers(pool, TENANT_B, [
      { key: 'usr_ops_4c', role: 'ADMIN' },
      { key: 'usr_buyer_4c', role: 'BUYER' },
    ]);
    const server = createAtithiOpsServer({
      pgPool: pool,
      sessionSecret,
      productSessionSecret,
      productRepository,
      razorpayWebhookSecret: webhookSecret,
      razorpayWebhookTenantId: TENANT_B,
      nodeEnv: 'test',
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}`;

    const tokens = new Map<string, string>();
    for (const [key, ident] of identities) {
      tokens.set(key, await durableLogin(base, ident, TENANT_B));
    }
    const bearer = (_tenantId: string, role: 'ADMIN' | 'BUYER', sub = 'usr_ops_4c') => {
      const token = tokens.get(sub);
      if (!token) throw new Error(`NO_DURABLE_TOKEN ${sub} ${role}`);
      return { 'content-type': 'application/json', authorization: `Bearer ${token}` };
    };

    try {
      const poOk = crypto.randomUUID();
      const poRetry = crypto.randomUUID();
      const poStale = crypto.randomUUID();
      const poPerm = crypto.randomUUID();

      await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        await client.query(
          `INSERT INTO atithi_v14.payout_outbox (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts, last_error) VALUES
             ($1, $2, $6, 50000, 'UPI', 'PENDING', 0, 5, NULL),
             ($1, $3, $7, 60000, 'UPI', 'PENDING', 0, 5, 'INIT_NET_ERR'),
             ($1, $4, $8, 70000, 'UPI', 'PENDING', 0, 5, NULL),
             ($1, $5, $9, 80000, 'UPI', 'PENDING', 0, 5, NULL)`,
          [
            TENANT_B,
            poOk,
            poRetry,
            poStale,
            poPerm,
            `4c-ok-${poOk}`,
            `4c-retry-${poRetry}`,
            `4c-stale-${poStale}`,
            `4c-perm-${poPerm}`,
          ]
        );
      });

      const adapter: PayoutProviderAdapter = {
        name: 'CI_TEST_ADAPTER',
        isConfigured: () => true,
        isDispatchEnabled: () => true,
        async dispatchPayout(job) {
          if (job.id === poOk) {
            return { status: 'SUCCEEDED', providerUtr: 'hdfc261226ok100' };
          }
          if (job.id === poRetry) {
            return { status: 'RETRYABLE_FAILURE', error: 'GATEWAY_503' };
          }
          if (job.id === poStale) {
            // Simulate slow network dispatch whose lease expired before completion commit
            await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
              await client.query(
                `UPDATE atithi_v14.payout_outbox
                 SET lease_expires_at = now() - interval '1 minute',
                     next_attempt_at = now() - interval '1 minute'
                 WHERE tenant_id = $1 AND id = $2`,
                [TENANT_B, poStale]
              );
            });
            return { status: 'SUCCEEDED', providerUtr: 'hdfc261226stl01' };
          }
          return { status: 'PERMANENT_FAILURE', error: 'INVALID_VPA' };
        },
      };

      const summary = await runPayoutDispatchCycle(pool, TENANT_B, 'worker-4c-1', adapter, {
        batchLimit: 10,
        leaseSeconds: 120,
        reclaimExpired: false,
        baseBackoffSeconds: 45,
      });

      assert.equal(summary.claimedCount, 4);
      assert.deepEqual(summary.succeededIds, [poOk]);
      assert.deepEqual(summary.retryWaitIds, [poRetry]);
      assert.deepEqual(summary.failedPermanentIds, [poPerm]);
      assert.deepEqual(summary.staleRejectedIds, [poStale]);
      assert.deepEqual(summary.ambiguousQuarantinedIds, []);
      // P2-04: deadLetteredIds includes direct permanent failures
      assert.equal(summary.deadLetteredCount, 1);
      assert.ok(summary.deadLetteredIds.includes(poPerm));

      // Verify RETRY_WAIT preserves last_error and advances next_attempt_at
      const retryRow = await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        const r = await client.query<{ status: string; last_error: string | null; future_backoff: boolean }>(
          `SELECT status, last_error, (next_attempt_at > now()) AS future_backoff
           FROM atithi_v14.payout_outbox
           WHERE tenant_id = $1 AND id = $2`,
          [TENANT_B, poRetry]
        );
        return r.rows[0];
      });
      assert.equal(retryRow.status, 'RETRY_WAIT');
      assert.equal(retryRow.future_backoff, true);
      assert.ok(retryRow.last_error?.includes('INIT_NET_ERR'));
      assert.ok(retryRow.last_error?.includes('GATEWAY_503'));

      // Reconcile while poStale has expired lease -> outboxConsistent === false, reconciled === false, staleLeaseCount === 1
      const recBefore = await fetch(`${base}/api/payouts/reconcile`, {
        method: 'GET',
        headers: bearer(TENANT_B, 'ADMIN'),
      });
      assert.equal(recBefore.status, 200);
      const recBeforeJson = (await recBefore.json()) as {
        outboxConsistent: boolean;
        fullySettled: boolean;
        reconciled: boolean;
        staleLeaseCount: number;
      };
      assert.equal(recBeforeJson.outboxConsistent, false);
      assert.equal(recBeforeJson.fullySettled, false);
      assert.equal(recBeforeJson.reconciled, false);
      assert.equal(recBeforeJson.staleLeaseCount, 1);

      // Tampered webhook signature MUST return 401 and insert 0 DB rows
      const tamperedEventId = `evt_tampered_${crypto.randomUUID()}`;
      const tamperedBody = JSON.stringify({
        id: tamperedEventId,
        event: 'payout.processed',
        payoutId: poStale,
        providerUtr: 'HDFC261226FAKE1',
      });
      const tamperedRes = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-razorpay-signature': '0'.repeat(64),
        },
        body: tamperedBody,
      });
      assert.equal(tamperedRes.status, 401);
      const tamperedCount = await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        const r = await client.query<{ c: number }>(
          'SELECT COUNT(*)::int AS c FROM atithi_v14.webhook_events WHERE tenant_id = $1 AND provider_event_id = $2',
          [TENANT_B, tamperedEventId]
        );
        return r.rows[0].c;
      });
      assert.equal(tamperedCount, 0);

      // Valid signed webhook reconciles poStale -> SUCCEEDED; duplicate replay -> DUPLICATE_IGNORED
      const validEventId = `evt_valid_${crypto.randomUUID()}`;
      const validBody = JSON.stringify({
        id: validEventId,
        event: 'payout.processed',
        payoutId: poStale,
        amountPaise: 70000,
        providerUtr: 'hdfc261226whk01',
      });
      const validSig = crypto.createHmac('sha256', webhookSecret).update(Buffer.from(validBody, 'utf8')).digest('hex');

      const whFirst = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': validSig },
        body: validBody,
      });
      assert.equal(whFirst.status, 200);
      const whFirstJson = (await whFirst.json()) as { status: string; payoutReconciled: boolean };
      assert.equal(whFirstJson.status, 'PROCESSED');
      assert.equal(whFirstJson.payoutReconciled, true);

      const whDup = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': validSig },
        body: validBody,
      });
      assert.equal(whDup.status, 200);
      const whDupJson = (await whDup.json()) as { status: string; payoutReconciled: boolean };
      assert.equal(whDupJson.status, 'DUPLICATE_IGNORED');
      assert.equal(whDupJson.payoutReconciled, false);

      // P1-02: Duplicate eventId with DIFFERENT payload fingerprint -> 409 PAYLOAD_FINGERPRINT_MISMATCH
      const alteredBody = JSON.stringify({
        id: validEventId,
        event: 'payout.processed',
        payoutId: poStale,
        amountPaise: 999999,
        providerUtr: 'hdfc261226whk01',
      });
      const alteredSig = crypto.createHmac('sha256', webhookSecret).update(Buffer.from(alteredBody, 'utf8')).digest('hex');
      const whMismatch = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': alteredSig },
        body: alteredBody,
      });
      assert.equal(whMismatch.status, 409);
      assert.equal(((await whMismatch.json()) as { status: string }).status, 'PAYLOAD_FINGERPRINT_MISMATCH');

      // P1-04: Amount mismatch on payout.processed -> recorded as IGNORED, returned with reason AMOUNT_MISSING_OR_MISMATCH
      const mismatchAmtEventId = `evt_amtmis_${crypto.randomUUID()}`;
      const mismatchAmtBody = JSON.stringify({
        id: mismatchAmtEventId,
        event: 'payout.processed',
        payoutId: poRetry,
        amountPaise: 99999,
        providerUtr: 'hdfc261226bad99',
      });
      const mismatchAmtSig = crypto.createHmac('sha256', webhookSecret).update(Buffer.from(mismatchAmtBody, 'utf8')).digest('hex');
      const whAmtMismatch = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': mismatchAmtSig },
        body: mismatchAmtBody,
      });
      assert.equal(whAmtMismatch.status, 200);
      const whAmtMismatchJson = (await whAmtMismatch.json()) as {
        status: string;
        payoutReconciled: boolean;
        reason: string;
      };
      assert.equal(whAmtMismatchJson.status, 'IGNORED');
      assert.equal(whAmtMismatchJson.payoutReconciled, false);
      assert.equal(whAmtMismatchJson.reason, 'AMOUNT_MISSING_OR_MISMATCH');

      // P1-04: Omitted amountPaise on payout.processed -> IGNORED (never settles!)
      const missingAmtEventId = `evt_missamt_${crypto.randomUUID()}`;
      const missingAmtBody = JSON.stringify({
        id: missingAmtEventId,
        event: 'payout.processed',
        payoutId: poRetry,
        providerUtr: 'hdfc261226miss1',
      });
      const missingAmtSig = crypto.createHmac('sha256', webhookSecret).update(Buffer.from(missingAmtBody, 'utf8')).digest('hex');
      const whMissingAmt = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': missingAmtSig },
        body: missingAmtBody,
      });
      assert.equal(whMissingAmt.status, 200);
      const whMissingAmtJson = (await whMissingAmt.json()) as {
        status: string;
        payoutReconciled: boolean;
        reason: string;
      };
      assert.equal(whMissingAmtJson.status, 'IGNORED');
      assert.equal(whMissingAmtJson.payoutReconciled, false);
      assert.equal(whMissingAmtJson.reason, 'AMOUNT_MISSING_OR_MISMATCH');

      // P1-04: payout.* missing valid payoutId -> IGNORED (PAYOUT_NOT_FOUND)
      const missingPidEventId = `evt_misspid_${crypto.randomUUID()}`;
      const missingPidBody = JSON.stringify({
        id: missingPidEventId,
        event: 'payout.processed',
        amountPaise: 50000,
        providerUtr: 'hdfc261226nopid',
      });
      const missingPidSig = crypto.createHmac('sha256', webhookSecret).update(Buffer.from(missingPidBody, 'utf8')).digest('hex');
      const whMissingPid = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': missingPidSig },
        body: missingPidBody,
      });
      assert.equal(whMissingPid.status, 200);
      const whMissingPidJson = (await whMissingPid.json()) as {
        status: string;
        payoutReconciled: boolean;
        reason: string;
      };
      assert.equal(whMissingPidJson.status, 'IGNORED');
      assert.equal(whMissingPidJson.payoutReconciled, false);
      assert.equal(whMissingPidJson.reason, 'PAYOUT_NOT_FOUND');

      // P1-04 (V14.26.3): Omitted amountPaise on payout.failed -> IGNORED (AMOUNT_MISSING_OR_MISMATCH)
      const failedNoAmtBody = JSON.stringify({
        id: `evt_fail_noamt_${crypto.randomUUID()}`,
        event: 'payout.failed',
        payoutId: poRetry,
        failureReason: 'BANK_REJECTED',
      });
      const failedNoAmtSig = crypto.createHmac('sha256', webhookSecret).update(Buffer.from(failedNoAmtBody, 'utf8')).digest('hex');
      const whFailedNoAmt = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': failedNoAmtSig },
        body: failedNoAmtBody,
      });
      assert.equal(whFailedNoAmt.status, 200);
      const whFailedNoAmtJson = (await whFailedNoAmt.json()) as {
        status: string;
        payoutReconciled: boolean;
        reason: string;
      };
      assert.equal(whFailedNoAmtJson.status, 'IGNORED');
      assert.equal(whFailedNoAmtJson.payoutReconciled, false);
      assert.equal(whFailedNoAmtJson.reason, 'AMOUNT_MISSING_OR_MISMATCH');

      // P1-04 (V14.26.3): Omitted amountPaise on payout.reversed -> IGNORED (AMOUNT_MISSING_OR_MISMATCH)
      const revNoAmtBody = JSON.stringify({
        id: `evt_rev_noamt_${crypto.randomUUID()}`,
        event: 'payout.reversed',
        payoutId: poOk,
        failureReason: 'MISSING_AMOUNT',
      });
      const revNoAmtSig = crypto.createHmac('sha256', webhookSecret).update(Buffer.from(revNoAmtBody, 'utf8')).digest('hex');
      const whRevNoAmt = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': revNoAmtSig },
        body: revNoAmtBody,
      });
      assert.equal(whRevNoAmt.status, 200);
      const whRevNoAmtJson = (await whRevNoAmt.json()) as {
        status: string;
        payoutReconciled: boolean;
        reason: string;
      };
      assert.equal(whRevNoAmtJson.status, 'IGNORED');
      assert.equal(whRevNoAmtJson.payoutReconciled, false);
      assert.equal(whRevNoAmtJson.reason, 'AMOUNT_MISSING_OR_MISMATCH');

      // P1-04 (V14.26.4): Unsupported payout.* event (payout.queued) -> recorded as IGNORED (never PROCESSED)
      const queuedEventId = `evt_queued_${crypto.randomUUID()}`;
      const queuedBody = JSON.stringify({
        id: queuedEventId,
        event: 'payout.queued',
        payoutId: poOk,
        amountPaise: 50000,
      });
      const queuedSig = crypto.createHmac('sha256', webhookSecret).update(Buffer.from(queuedBody, 'utf8')).digest('hex');
      const whQueued = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': queuedSig },
        body: queuedBody,
      });
      assert.equal(whQueued.status, 200);
      const whQueuedJson = (await whQueued.json()) as {
        accepted: boolean;
        status: string;
        payoutReconciled: boolean;
        reason: string;
      };
      assert.equal(whQueuedJson.accepted, true);
      assert.equal(whQueuedJson.status, 'IGNORED');
      assert.equal(whQueuedJson.payoutReconciled, false);
      assert.equal(whQueuedJson.reason, 'UNSUPPORTED_EVENT_TYPE');
      const queuedDbStatus = await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        const r = await client.query<{ status: string }>(
          `SELECT status FROM atithi_v14.webhook_events WHERE tenant_id = $1 AND provider_event_id = $2`,
          [TENANT_B, queuedEventId]
        );
        return r.rows[0]?.status;
      });
      assert.equal(queuedDbStatus, 'IGNORED');

      // RBAC check: BUYER denied GET /api/payouts/reconcile (403)
      const buyerRec = await fetch(`${base}/api/payouts/reconcile`, {
        method: 'GET',
        headers: bearer(TENANT_B, 'BUYER', 'usr_buyer_4c'),
      });
      assert.equal(buyerRec.status, 403);

      // Final reconciliation metrics on TENANT_B MUST be honest (outboxConsistent=true, fullySettled/reconciled=false)
      const recAfter = await fetch(`${base}/api/payouts/reconcile`, {
        method: 'GET',
        headers: bearer(TENANT_B, 'ADMIN'),
      });
      assert.equal(recAfter.status, 200);
      const recJson = (await recAfter.json()) as {
        pendingCount: number;
        dispatchingCount: number;
        retryWaitCount: number;
        succeededCount: number;
        deadLetterCount: number;
        staleLeaseCount: number;
        totalSucceededPaise: number;
        totalDisbursedPaise: number;
        reversalOutstandingPaise: number;
        netDisbursedPaise: number;
        unmatchedWebhookCount: number;
        missingUtrCount: number;
        outboxConsistent: boolean;
        fullySettled: boolean;
        reconciled: boolean;
      };
      assert.equal(recJson.pendingCount, 0);
      assert.equal(recJson.dispatchingCount, 0);
      assert.equal(recJson.retryWaitCount, 1);
      assert.equal(recJson.succeededCount, 2);
      assert.equal(recJson.deadLetterCount, 1);
      assert.equal(recJson.staleLeaseCount, 0);
      assert.equal(recJson.totalSucceededPaise, 120_000);
      assert.equal(recJson.totalDisbursedPaise, 120_000);
      assert.equal(recJson.reversalOutstandingPaise, 0);
      assert.equal(recJson.netDisbursedPaise, 120_000);
      assert.equal(recJson.unmatchedWebhookCount, 6);
      assert.equal(recJson.missingUtrCount, 0);
      assert.equal(recJson.outboxConsistent, true);
      assert.equal(recJson.fullySettled, false);
      assert.equal(recJson.reconciled, false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
    }
  }
);

test(
  '[PG-11] V14.26.2 Stage 4C-3: reclaimed lookup-before-redispatch, AMBIGUOUS_OUTCOME double-payout prevention, and payout_reversals durability with 2000-char last_error',
  { skip: skipReason },
  async () => {
    const { createAtithiOpsServer } = await import('./index');
    const { runPayoutDispatchCycle, SUBMISSION_UNKNOWN_MARKER } = await import('./payoutWorker');

    const sessionSecret = 'ci-stage4c3-session-secret-at-least-32-chars!';
    const productSessionSecret = 'ci-stage4c3-product-session-secret-at-least-32!!';
    const webhookSecret = 'ci-stage4c3-razorpay-webhook-secret';
    const pool = createPgPool({ connectionString: DATABASE_URL });
    const productRepository = createPgProductRepository(pool, { role: 'app_runtime' });
    const identities = await provisionDurableUsers(pool, TENANT_B, [{ key: 'usr_admin_4c3', role: 'ADMIN' }]);
    const server = createAtithiOpsServer({
      pgPool: pool,
      sessionSecret,
      productSessionSecret,
      productRepository,
      razorpayWebhookSecret: webhookSecret,
      razorpayWebhookTenantId: TENANT_B,
      nodeEnv: 'test',
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}`;

    const adminToken = await durableLogin(base, identities.get('usr_admin_4c3')!, TENANT_B);
    const adminHeaders = {
      'content-type': 'application/json',
      authorization: `Bearer ${adminToken}`,
    };

    try {
      const recBefore = (await (
        await fetch(`${base}/api/payouts/reconcile`, { method: 'GET', headers: adminHeaders })
      ).json()) as {
        totalSucceededPaise: number;
        reversalOutstandingPaise: number;
        netDisbursedPaise: number;
        ambiguousOutcomeCount: number;
      };

      // 1. P2-02: Unconfigured adapter claims 0 rows and burns 0 attempts
      const poUnconf = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        await client.query(
          `INSERT INTO atithi_v14.payout_outbox (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts)
           VALUES ($1, $2, $3, 1000000, 'UPI', 'PENDING', 0, 5)`,
          [TENANT_B, poUnconf, `4c3-ambig-${poUnconf}`]
        );
      });

      const unconfAdapter: PayoutProviderAdapter = {
        name: 'UNCONFIGURED',
        isConfigured: () => false,
        isDispatchEnabled: () => false,
        async dispatchPayout() {
          throw new Error('MUST_NOT_BE_CALLED');
        },
      };
      const unconfSummary = await runPayoutDispatchCycle(pool, TENANT_B, 'worker-unconf', unconfAdapter);
      assert.equal(unconfSummary.skippedReason, 'PROVIDER_NOT_CONFIGURED');
      assert.equal(unconfSummary.claimedCount, 0);

      const unconfRow = await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        const r = await client.query<{ status: string; attempts: number }>(
          'SELECT status, attempts FROM atithi_v14.payout_outbox WHERE tenant_id = $1 AND id = $2',
          [TENANT_B, poUnconf]
        );
        return r.rows[0];
      });
      assert.equal(unconfRow.status, 'PENDING');
      assert.equal(unconfRow.attempts, 0);

      // 2. P0-01: Ambiguous throw after provider accepts ₹10,000 MUST quarantine — Worker B MUST NOT dispatch twice!
      let dispatchCount = 0;
      const ambigAdapter: PayoutProviderAdapter = {
        name: 'AMBIGUOUS_NETWORK_ADAPTER',
        isConfigured: () => true,
        isDispatchEnabled: () => true,
        async dispatchPayout() {
          dispatchCount += 1;
          throw new Error('ECONNRESET_AFTER_POST');
        },
      };
      const firstRun = await runPayoutDispatchCycle(pool, TENANT_B, 'worker-a', ambigAdapter, {
        reclaimExpired: false,
      });
      assert.equal(dispatchCount, 1);
      assert.ok(firstRun.ambiguousQuarantinedIds.includes(poUnconf));
      assert.ok(firstRun.deadLetteredIds.includes(poUnconf));
      assert.equal(firstRun.retryWaitIds.includes(poUnconf), false);

      const secondRun = await runPayoutDispatchCycle(pool, TENANT_B, 'worker-b', ambigAdapter, {
        reclaimExpired: true,
      });
      assert.equal(dispatchCount, 1, 'Double-payout prevented: Worker B must NOT re-dispatch quarantined row');
      assert.equal(secondRun.claimedCount, 0);

      const quarantinedRow = await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        const r = await client.query<{ status: string; last_error: string | null }>(
          'SELECT status, last_error FROM atithi_v14.payout_outbox WHERE tenant_id = $1 AND id = $2',
          [TENANT_B, poUnconf]
        );
        return r.rows[0];
      });
      assert.equal(quarantinedRow.status, 'DEAD_LETTER');
      assert.ok(quarantinedRow.last_error?.includes(SUBMISSION_UNKNOWN_MARKER));

      // 3. P0-01: Reclaimed job calls lookupPayoutStatus BEFORE dispatchPayout (0 duplicate dispatches for SUCCEEDED, PENDING, or NOT_FOUND without provider idempotency)
      const poReclaimedOk = crypto.randomUUID();
      const poReclaimedPending = crypto.randomUUID();
      const poReclaimedNotFound = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        await client.query(
          `INSERT INTO atithi_v14.payout_outbox
             (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts, claim_owner, claim_generation, lease_expires_at, next_attempt_at, last_dispatched_at, created_at)
           VALUES
             ($1, $2, $5, 300000, 'UPI', 'DISPATCHING', 1, 5, 'worker-crashed', 1, now() - interval '2 minutes', now() - interval '2 minutes', now() - interval '5 minutes', now() - interval '10 minutes'),
             ($1, $3, $6, 400000, 'UPI', 'DISPATCHING', 1, 5, 'worker-crashed', 1, now() - interval '2 minutes', now() - interval '2 minutes', now() - interval '5 minutes', now() - interval '10 minutes'),
             ($1, $4, $7, 250000, 'UPI', 'DISPATCHING', 1, 5, 'worker-crashed', 1, now() - interval '2 minutes', now() - interval '2 minutes', now() - interval '5 minutes', now() - interval '10 minutes')`,
          [
            TENANT_B,
            poReclaimedOk,
            poReclaimedPending,
            poReclaimedNotFound,
            `4c3-rec-ok-${poReclaimedOk}`,
            `4c3-rec-pend-${poReclaimedPending}`,
            `4c3-rec-nf-${poReclaimedNotFound}`,
          ]
        );
      });

      let reclaimDispatchCalls = 0;
      const lookupKeys: string[] = [];
      const reclaimAdapter: PayoutProviderAdapter = {
        name: 'RECLAIM_LOOKUP_ADAPTER',
        isConfigured: () => true,
        isDispatchEnabled: () => true,
        // supportsProviderIdempotency intentionally omitted (defaults to false -> fail closed!)
        async dispatchPayout() {
          reclaimDispatchCalls += 1;
          throw new Error('MUST_NOT_REDISPATCH_RECLAIMED_JOB');
        },
        async lookupPayoutStatus(key) {
          lookupKeys.push(key);
          if (key === `4c3-rec-ok-${poReclaimedOk}`) {
            return { status: 'SUCCEEDED', providerUtr: 'icic261226rec01' };
          }
          if (key === `4c3-rec-nf-${poReclaimedNotFound}`) {
            return 'NOT_FOUND';
          }
          return { status: 'PENDING' };
        },
      };
      const reclaimRun = await runPayoutDispatchCycle(pool, TENANT_B, 'worker-reclaim', reclaimAdapter, {
        reclaimExpired: true,
      });
      assert.equal(
        reclaimDispatchCalls,
        0,
        'Must NEVER call dispatchPayout when reclaimed lookup returns SUCCEEDED, PENDING, or NOT_FOUND without supportsProviderIdempotency'
      );
      assert.ok(lookupKeys.includes(`4c3-rec-ok-${poReclaimedOk}`));
      assert.ok(lookupKeys.includes(`4c3-rec-pend-${poReclaimedPending}`));
      assert.ok(lookupKeys.includes(`4c3-rec-nf-${poReclaimedNotFound}`));
      assert.ok(reclaimRun.succeededIds.includes(poReclaimedOk));
      // e8ba250 (migration 034e) added the NON-terminal state 'PENDING_RECONCILIATION': a
      // reclaimed row whose provider lookup answers PENDING is routed there by
      // markPendingReconciliation (server/payoutWorker.ts:566-568, :499-507) so a genuine later
      // webhook can still settle it. The pre-034e behaviour (immutable DEAD_LETTER quarantine) is
      // exactly the P0 funds-reconciliation defect, so asserting ambiguousQuarantinedIds here was
      // pinning the bug, not the contract. NOT_FOUND stays quarantined (:557-560).
      assert.ok(
        reclaimRun.pendingReconciliationIds.includes(poReclaimedPending),
        'lookup=PENDING on a reclaimed job must land in pendingReconciliationIds, NOT ambiguousQuarantinedIds'
      );
      assert.equal(
        reclaimRun.ambiguousQuarantinedIds.includes(poReclaimedPending),
        false,
        'accepted-but-pending payout must NEVER be quarantined to immutable DEAD_LETTER'
      );
      assert.ok(reclaimRun.ambiguousQuarantinedIds.includes(poReclaimedNotFound));

      // 4. P1-05: ₹5,000 payout with 2,000-char last_error receives TWO distinct payout.reversed webhooks
      //    -> first succeeds (netDisbursedPaise delta === 0), second rejected REVERSAL_EXCEEDS_DISBURSED (never negative!)
      const recBeforeRev = (await (
        await fetch(`${base}/api/payouts/reconcile`, { method: 'GET', headers: adminHeaders })
      ).json()) as {
        totalSucceededPaise: number;
        reversalOutstandingPaise: number;
        netDisbursedPaise: number;
      };
      const poRev = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        await client.query(
          `INSERT INTO atithi_v14.payout_outbox (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts, last_error)
           VALUES ($1, $2, $3, 500000, 'UPI', 'PENDING', 0, 5, repeat('X', 2000))`,
          [TENANT_B, poRev, `4c3-rev-${poRev}`]
        );
      });
      const okAdapter: PayoutProviderAdapter = {
        name: 'OK_ADAPTER',
        isConfigured: () => true,
        isDispatchEnabled: () => true,
        async dispatchPayout() {
          return { status: 'SUCCEEDED', providerUtr: 'icic261226rev01' };
        },
      };
      const revDispatch = await runPayoutDispatchCycle(pool, TENANT_B, 'worker-rev', okAdapter, {
        reclaimExpired: false,
      });
      assert.deepEqual(revDispatch.succeededIds, [poRev]);

      // P1-05 (V14.26.4): Partial payout.reversed (₹2,000 on ₹5,000 payout) MUST be rejected as PARTIAL_REVERSAL_UNSUPPORTED
      const partialRevBody = JSON.stringify({
        id: `evt_rev_partial_${crypto.randomUUID()}`,
        event: 'payout.reversed',
        payoutId: poRev,
        amountPaise: 200000,
        failureReason: 'PARTIAL_ATTEMPT',
      });
      const partialRevSig = crypto.createHmac('sha256', webhookSecret).update(Buffer.from(partialRevBody, 'utf8')).digest('hex');
      const partialRevRes = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': partialRevSig },
        body: partialRevBody,
      });
      assert.equal(partialRevRes.status, 200);
      const partialRevJson = (await partialRevRes.json()) as {
        status: string;
        payoutReconciled: boolean;
        reason: string;
      };
      assert.equal(partialRevJson.status, 'IGNORED');
      assert.equal(partialRevJson.payoutReconciled, false);
      assert.equal(partialRevJson.reason, 'PARTIAL_REVERSAL_UNSUPPORTED');

      const revEventId = `evt_rev_${crypto.randomUUID()}`;
      const revBody = JSON.stringify({
        id: revEventId,
        event: 'payout.reversed',
        payoutId: poRev,
        amountPaise: 500000,
        failureReason: 'BANK_ACCOUNT_CLOSED',
      });
      const revSig = crypto.createHmac('sha256', webhookSecret).update(Buffer.from(revBody, 'utf8')).digest('hex');
      const revRes = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-razorpay-signature': revSig,
          'x-tenant-id': TENANT_A, // spoofed header ignored!
        },
        body: revBody,
      });
      assert.equal(revRes.status, 200);
      assert.equal(((await revRes.json()) as { status: string; payoutReconciled: boolean }).payoutReconciled, true);

      // Second DISTINCT reversal webhook on the same ₹5,000 payout MUST be rejected as REVERSAL_EXCEEDS_DISBURSED!
      const revBody2 = JSON.stringify({
        id: `evt_rev_dup_${crypto.randomUUID()}`,
        event: 'payout.reversed',
        payoutId: poRev,
        amountPaise: 500000,
        failureReason: 'DUPLICATE_PROVIDER_REVERSAL',
      });
      const revSig2 = crypto.createHmac('sha256', webhookSecret).update(Buffer.from(revBody2, 'utf8')).digest('hex');
      const revRes2 = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': revSig2 },
        body: revBody2,
      });
      assert.equal(revRes2.status, 200);
      const revJson2 = (await revRes2.json()) as {
        status: string;
        payoutReconciled: boolean;
        reason: string;
      };
      assert.equal(revJson2.status, 'IGNORED');
      assert.equal(revJson2.payoutReconciled, false);
      assert.equal(revJson2.reason, 'REVERSAL_EXCEEDS_DISBURSED');

      // 5. P1-08 (V14.26.4): Legacy [REVERSED_PAISE:...] backfill uses MAX() across all markers,
      //    caps at amount_paise, is idempotent, AND skips payouts that already have a modern payout_reversals row.
      const poLegacy = crypto.randomUUID();
      const poOverlap = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        await client.query(
          `INSERT INTO atithi_v14.payout_outbox
             (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts, provider_utr, last_error, last_dispatched_at, settled_at, created_at)
           VALUES
             ($1, $2, $4, 500000, 'UPI', 'SUCCEEDED', 1, 5, 'HDFC261226LEG01', 'OLD [REVERSED_PAISE:100000] | NEW [REVERSED_PAISE:500000]', now() - interval '5 minutes', now() - interval '2 minutes', now() - interval '10 minutes'),
             ($1, $3, $5, 500000, 'UPI', 'SUCCEEDED', 1, 5, 'HDFC261226OVL01', 'LEGACY [REVERSED_PAISE:500000]', now() - interval '5 minutes', now() - interval '2 minutes', now() - interval '10 minutes')`,
          [TENANT_B, poLegacy, poOverlap, `4c3-legacy-${poLegacy}`, `4c4-overlap-${poOverlap}`]
        );
      });
      // Record a modern reversal row on poOverlap before running the backfill
      const overlapRevBody = JSON.stringify({
        id: `evt_rev_overlap_${crypto.randomUUID()}`,
        event: 'payout.reversed',
        payoutId: poOverlap,
        amountPaise: 500000,
        failureReason: 'MODERN_REVERSAL_BEFORE_BACKFILL',
      });
      const overlapRevSig = crypto.createHmac('sha256', webhookSecret).update(Buffer.from(overlapRevBody, 'utf8')).digest('hex');
      const overlapRevRes = await fetch(`${base}/api/webhooks/razorpay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': overlapRevSig },
        body: overlapRevBody,
      });
      assert.equal(overlapRevRes.status, 200);
      assert.equal(((await overlapRevRes.json()) as { payoutReconciled: boolean }).payoutReconciled, true);

      const backfillSql = `
        INSERT INTO atithi_v14.payout_reversals (
          tenant_id, id, payout_id, provider_event_id, amount_paise, reason
        )
        SELECT
          po.tenant_id,
          md5(po.tenant_id::text || ':legacy_reversal:' || po.id::text)::uuid,
          po.id,
          'legacy_backfill_' || po.id::text,
          LEAST(parsed.max_reversed_paise, po.amount_paise::numeric)::bigint,
          'LEGACY_LAST_ERROR_BACKFILL'
        FROM atithi_v14.payout_outbox po
        CROSS JOIN LATERAL (
          SELECT MAX(m[1]::numeric) AS max_reversed_paise
          FROM regexp_matches(po.last_error, '\\[REVERSED_PAISE:([0-9]+)\\]', 'g') AS m
        ) parsed
        WHERE po.status = 'SUCCEEDED'
          AND po.last_error ~ '\\[REVERSED_PAISE:[0-9]+\\]'
          AND parsed.max_reversed_paise > 0
          AND parsed.max_reversed_paise <= 9007199254740991
          AND NOT EXISTS (
            SELECT 1
            FROM atithi_v14.payout_reversals r
            WHERE r.tenant_id = po.tenant_id
              AND r.payout_id = po.id
          )
        ON CONFLICT (tenant_id, provider_event_id) DO NOTHING`;
      const bfFirst = await withTenantTx(pool, { tenantId: TENANT_B }, (client) => client.query(backfillSql));
      const bfSecond = await withTenantTx(pool, { tenantId: TENANT_B }, (client) => client.query(backfillSql));
      assert.equal(bfFirst.rowCount, 1, 'Backfill must insert poLegacy only and skip poOverlap which already has a modern reversal row');
      assert.equal(bfSecond.rowCount, 0);

      const legacyRevCheck = await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        const leg = await client.query<{ amount_paise: string }>(
          `SELECT amount_paise::text AS amount_paise FROM atithi_v14.payout_reversals WHERE tenant_id = $1 AND payout_id = $2`,
          [TENANT_B, poLegacy]
        );
        const ovl = await client.query<{ c: number }>(
          `SELECT COUNT(*)::int AS c FROM atithi_v14.payout_reversals WHERE tenant_id = $1 AND payout_id = $2`,
          [TENANT_B, poOverlap]
        );
        return { legacyAmount: leg.rows[0]?.amount_paise, overlapCount: ovl.rows[0]?.c };
      });
      assert.equal(legacyRevCheck.legacyAmount, '500000', 'MAX() must extract 500000 instead of first match 100000');
      assert.equal(legacyRevCheck.overlapCount, 1, 'Modern reversal row must never be double-reversed by legacy backfill');

      const recAfter = (await (
        await fetch(`${base}/api/payouts/reconcile`, { method: 'GET', headers: adminHeaders })
      ).json()) as {
        totalSucceededPaise: number;
        reversalOutstandingPaise: number;
        netDisbursedPaise: number;
        ambiguousOutcomeCount: number;
        fullySettled: boolean;
        reconciled: boolean;
      };
      // poRev (₹5,000), poOverlap (₹5,000), and poLegacy (₹5,000 backfilled) ALL contribute ₹0 net disbursed (never -₹5k)!
      assert.equal(recAfter.totalSucceededPaise - recBeforeRev.totalSucceededPaise, 1_500_000);
      assert.equal(recAfter.reversalOutstandingPaise - recBeforeRev.reversalOutstandingPaise, 1_500_000);
      assert.equal(recAfter.netDisbursedPaise - recBeforeRev.netDisbursedPaise, 0);
      assert.equal(recAfter.totalSucceededPaise - recBefore.totalSucceededPaise, 1_800_000);
      // 034e (e8ba250) CHANGED THIS COUNT, and the change IS the fix working — not a regression and
      // not a weakened assertion. `ambiguousOutcomeCount` is
      // COUNT(*) FILTER (WHERE last_error LIKE '%[PROVIDER_SUBMISSION_UNKNOWN]%') (server/index.ts:2737-2740),
      // i.e. "money state unknown to us". Pre-034e THREE rows carried that marker; post-034e exactly TWO do:
      //   poUnconf             DEAD_LETTER            ECONNRESET after POST -> SUBMISSION_UNKNOWN  (kept)
      //   poReclaimedNotFound  DEAD_LETTER            NOT_FOUND quarantine  -> SUBMISSION_UNKNOWN  (kept)
      //   poReclaimedPending   PENDING_RECONCILIATION provider ANSWERED PENDING -> the worker now
      //                        writes [PROVIDER_PENDING_RECONCILIATION] (payoutWorker.ts:499-507,
      //                        :566-568, marker const :55) because an accepted-but-pending payout is
      //                        reconcilable, NOT an unknown submission. No diagnostic is lost: the
      //                        third row keeps its own marker, asserted immediately below.
      assert.equal(recAfter.ambiguousOutcomeCount - recBefore.ambiguousOutcomeCount, 2);
      const pendingDiagRow = await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        const r = await client.query<{ status: string; last_error: string | null }>(
          'SELECT status, last_error FROM atithi_v14.payout_outbox WHERE tenant_id = $1 AND id = $2',
          [TENANT_B, poReclaimedPending]
        );
        return r.rows[0];
      });
      assert.equal(
        pendingDiagRow.status,
        'PENDING_RECONCILIATION',
        'the third anomaly row must be non-terminal, which is precisely why it left the ambiguous count'
      );
      assert.ok(
        (pendingDiagRow.last_error ?? '').includes('[PROVIDER_PENDING_RECONCILIATION]'),
        `ambiguous accounting must move to a distinct marker, not vanish: ${pendingDiagRow.last_error}`
      );
      assert.ok(
        !(pendingDiagRow.last_error ?? '').includes(SUBMISSION_UNKNOWN_MARKER),
        'a provider-answered-PENDING row must NOT be labelled as an unknown submission'
      );
      assert.equal(recAfter.fullySettled, false);
      assert.equal(recAfter.reconciled, false);

      // 3b. P0-034e STATE MACHINE, PROVEN ON REAL PG16 (not text-matched).
      //
      // ORDERING CONSTRAINT (learned the hard way from remote CI #662 on 7e93817): this block MUST
      // run AFTER the recBefore/recAfter money-delta assertions above. GET /api/payouts/reconcile
      // aggregates TENANT_B-wide totals, and step (ii) here settles a real 400,000-paise row to
      // SUCCEEDED. Executed earlier, it inflated
      //   recAfter.totalSucceededPaise - recBefore.totalSucceededPaise  1,800,000 -> 2,200,000
      // which is exactly the CI #662 failure. That +400,000 was legitimate settlement money, not a
      // double payout — but an out-of-band write must never sit inside a money-delta window.
      //
      // Per-row paise attribution of the 1,800,000 window (verified below this block by the
      // zero-double-payout assertions):
      //   poReclaimedOk        300,000  SUCCEEDED  (lookup=SUCCEEDED -> completePayoutClaim, 0 dispatches)
      //   poRev                500,000  SUCCEEDED  (webhook) then reversed 500,000 -> net 0
      //   poOverlap            500,000  SUCCEEDED  (webhook) then reversed 500,000 -> net 0
      //   poLegacy             500,000  SUCCEEDED  (legacy backfill) then reversed 500,000 -> net 0
      //   poUnconf             DEAD_LETTER      -> excluded from totalSucceededPaise
      //   poReclaimedNotFound  DEAD_LETTER      -> excluded (NOT_FOUND quarantine kept)
      //   poReclaimedPending   PENDING_RECONCILIATION at snapshot time -> excluded (non-terminal,
      //                          NOT counted as succeeded); 034e step (ii) below settles it.
      //   sum = 300,000 + 3 * 500,000 = 1,800,000  (assertion left byte-identical, not re-baselined)
      //
      //   (i)   lookup=PENDING actually persisted status='PENDING_RECONCILIATION',

      //     (ii)  the exact webhook UPDATE (server/webhooks.ts:275-287) settles it forward to
      //           SUCCEEDED, i.e. the row is NOT stranded,
      //     (iii) the 034e CHECK constraint is live (an invented status is rejected), and
      //     (iv)  terminal rows stay immutable: guard_payout_outbox_update
      //           (db/migrations/001_atithi_v14.sql:672-692) raises on any status change of a
      //           SUCCEEDED or DEAD_LETTER row -> zero weakening of the audit guarantees.
      const reconRow = await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        const r = await client.query<{ status: string; attempts: number }>(
          'SELECT status, attempts FROM atithi_v14.payout_outbox WHERE tenant_id = $1 AND id = $2',
          [TENANT_B, poReclaimedPending]
        );
        return r.rows[0];
      });
      assert.equal(
        reconRow.status,
        'PENDING_RECONCILIATION',
        'pendingReconciliationIds must correspond to a real persisted non-terminal state'
      );

      const settledRecon = await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        const r = await client.query<{ status: string; provider_utr: string | null }>(
          `UPDATE atithi_v14.payout_outbox
           SET status = 'SUCCEEDED',
               provider_utr = $3,
               last_dispatched_at = GREATEST(COALESCE(last_dispatched_at, created_at), created_at),
               settled_at = GREATEST(now(), COALESCE(last_dispatched_at, created_at), created_at),
               lease_expires_at = NULL,
               claim_owner = NULL
           WHERE tenant_id = $1
             AND id = $2::uuid
             AND status NOT IN ('SUCCEEDED', 'DEAD_LETTER')
           RETURNING status, provider_utr`,
          [TENANT_B, poReclaimedPending, 'icic261226rec02']
        );
        return r.rows[0];
      });
      assert.equal(
        settledRecon.status,
        'SUCCEEDED',
        'PENDING_RECONCILIATION -> SUCCEEDED MUST be allowed (webhook settles it forward)'
      );
      assert.equal(settledRecon.provider_utr, 'icic261226rec02');

      // Negative control: 034e replaced the status CHECK, it did not remove it.
      await assert.rejects(
        withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
          await client.query(
            `INSERT INTO atithi_v14.payout_outbox (tenant_id, id, idempotency_key, amount_paise, channel, status)
             VALUES ($1, $2, $3, 100000, 'UPI', 'ALMOST_SUCCEEDED')`,
            [TENANT_B, crypto.randomUUID(), `4c3-034e-neg-${crypto.randomUUID()}`]
          );
        }),
        /check constraint/i,
        'status CHECK constraint must still reject values outside the 034e allowlist'
      );

      // (iv-a) the row that just became terminal must refuse any further status change.
      await assert.rejects(
        withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
          await client.query(
            `UPDATE atithi_v14.payout_outbox SET status = 'RETRY_WAIT'
             WHERE tenant_id = $1 AND id = $2`,
            [TENANT_B, poReclaimedPending]
          );
        }),
        /Terminal payout_outbox rows/i,
        'SUCCEEDED rows must remain immutable (034e kept the terminal guard intact)'
      );

      // (iv-b) same for DEAD_LETTER, and the allowed audit-note-only write must still work.
      const poDeadImmutable = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        await client.query(
          `INSERT INTO atithi_v14.payout_outbox (tenant_id, id, idempotency_key, amount_paise, channel, status, attempts, max_attempts, last_error)
           VALUES ($1, $2, $3, 150000, 'NEFT', 'DEAD_LETTER', 5, 5, 'original quarantine reason')`,
          [TENANT_B, poDeadImmutable, `4c3-034e-dead-${poDeadImmutable}`]
        );
      });
      await assert.rejects(
        withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
          await client.query(
            `UPDATE atithi_v14.payout_outbox SET status = 'SUCCEEDED', provider_utr = 'icic261226rec99'
             WHERE tenant_id = $1 AND id = $2`,
            [TENANT_B, poDeadImmutable]
          );
        }),
        /Terminal payout_outbox rows/i,
        'DEAD_LETTER rows must remain immutable'
      );
      const deadNote = await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        const r = await client.query<{ status: string; last_error: string | null }>(
          `UPDATE atithi_v14.payout_outbox SET last_error = last_error || ' | audit note only'
           WHERE tenant_id = $1 AND id = $2 RETURNING status, last_error`,
          [TENANT_B, poDeadImmutable]
        );
        return r.rows[0];
      });
      assert.equal(deadNote.status, 'DEAD_LETTER', 'audit notes must remain the ONLY permitted terminal write');
      assert.ok(deadNote.last_error?.includes('audit note only'));

      // Zero double-payout proof for the settle above: exactly ONE SUCCEEDED row exists for this
      // payout id AND for its idempotency key, the sum equals the single 400,000-paise amount, and
      // the dispatch adapter was NEVER invoked for it (reclaimDispatchCalls === 0), so the money
      // moved only through the provider-answer path, never through a second transfer.
      const reconDupes = await withTenantTx(pool, { tenantId: TENANT_B }, async (client) => {
        const byId = await client.query<{ n: string; s: string }>(
          `SELECT count(*)::text AS n, coalesce(sum(amount_paise), 0)::text AS s
             FROM atithi_v14.payout_outbox
            WHERE tenant_id = $1 AND id = $2 AND status = 'SUCCEEDED'`,
          [TENANT_B, poReclaimedPending]
        );
        const byKey = await client.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM atithi_v14.payout_outbox
            WHERE tenant_id = $1 AND idempotency_key = $2 AND status = 'SUCCEEDED'`,
          [TENANT_B, `4c3-rec-pend-${poReclaimedPending}`]
        );
        const totalUtr = await client.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM atithi_v14.payout_outbox
            WHERE tenant_id = $1 AND provider_utr = 'icic261226rec02'`,
          [TENANT_B]
        );
        return { byId: byId.rows[0], byKey: byKey.rows[0], totalUtr: totalUtr.rows[0] };
      });
      assert.equal(reconDupes.byId.n, '1', 'exactly one SUCCEEDED row per payout id');
      assert.equal(reconDupes.byId.s, '400000', 'the settled amount must equal the single payout amount');
      assert.equal(reconDupes.byKey.n, '1', 'no duplicate SUCCEEDED row for the same idempotency key');
      assert.equal(reconDupes.totalUtr.n, '1', 'the settlement UTR must be attached to exactly one row');
      assert.equal(reclaimDispatchCalls, 0, 'zero dispatchPayout calls: webhook-only settlement, no double payout');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
    }
  }
);

test(
  '[PG-12] V14.29: atithi_product_v1 RLS, durable sessions revocation, audience isolation, QR sequence, self-approval/resolution guards',
  { skip: skipReason },
  async () => {
    const pool = createPgPool({ connectionString: DATABASE_URL });
    const sessionSecret = 'pg11_engine_secret_at_least_32_characters_ok';
    const productSessionSecret = 'pg11_product_isolated_secret_at_least_32_ok!';
    const qrSigningSecret = 'pg11_qr_signing_secret_at_least_32_chars_ok!';

    const buyerAId = crypto.randomUUID();
    const agencyAId = crypto.randomUUID();
    const workerA1UserId = crypto.randomUUID();
    const workerA2UserId = crypto.randomUUID();
    const adminAId = crypto.randomUUID();
    const buyerBId = crypto.randomUUID();
    const workerA1Id = crypto.randomUUID();
    const workerA2Id = crypto.randomUUID();
    const propertyAId = crypto.randomUUID();
    const suffix = crypto.randomUUID().slice(0, 8);

    const pws = {
      buyerA: `PgBuyerA!${suffix}`,
      agencyA: `PgAgencyA!${suffix}`,
      workerA1: `PgWorkerA1!${suffix}`,
      workerA2: `PgWorkerA2!${suffix}`,
      adminA: `PgAdminA!${suffix}`,
      buyerB: `PgBuyerB!${suffix}`,
    };

    const emails = {
      buyerA: `pg11-buyer-a-${suffix}@test.local`,
      agencyA: `pg11-agency-a-${suffix}@test.local`,
      workerA1: `pg11-worker-a1-${suffix}@test.local`,
      workerA2: `pg11-worker-a2-${suffix}@test.local`,
      adminA: `pg11-admin-a-${suffix}@test.local`,
      buyerB: `pg11-buyer-b-${suffix}@test.local`,
    };

    await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
      const insertUser = (id: string, email: string, role: string, name: string, prop: string | null, pw: string) =>
        client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [TENANT_A, id, email, role, name, prop, hashPassword(pw)]
        );
      await insertUser(buyerAId, emails.buyerA, 'BUYER', 'PG11 Buyer A', propertyAId, pws.buyerA);
      await insertUser(agencyAId, emails.agencyA, 'AGENCY', 'PG11 Agency A', null, pws.agencyA);
      await insertUser(workerA1UserId, emails.workerA1, 'WORKER', 'PG11 Worker A1', null, pws.workerA1);
      await insertUser(workerA2UserId, emails.workerA2, 'WORKER', 'PG11 Worker A2', null, pws.workerA2);
      await insertUser(adminAId, emails.adminA, 'ADMIN', 'PG11 Admin A', null, pws.adminA);

      const phoneHash1 = crypto.createHash('sha256').update(`+91999${suffix}1`).digest('hex');
      const phoneHash2 = crypto.createHash('sha256').update(`+91999${suffix}2`).digest('hex');
      await client.query(
        `INSERT INTO atithi_product_v1.workers (tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active)
         VALUES ($1, $2, $3, $4, 'PG11 Worker One', $5, true, true),
                ($1, $6, $7, $4, 'PG11 Worker Two', $8, true, true)`,
        [TENANT_A, workerA1Id, workerA1UserId, agencyAId, phoneHash1, workerA2Id, workerA2UserId, phoneHash2]
      );
    });

    await withTenantTx(pool, { tenantId: TENANT_B, role: 'app_runtime' }, async (client) => {
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
         VALUES ($1, $2, $3, 'BUYER', 'PG11 Buyer B', $4, $5)`,
        [TENANT_B, buyerBId, emails.buyerB, crypto.randomUUID(), hashPassword(pws.buyerB)]
      );
    });

    // P0-04: Default repo WITHOUT knownTenantIds running under restricted app_runtime via lookup_user_for_login
    const repo = createPgProductRepository(pool, {
      role: 'app_runtime',
    });
    const server = createAtithiOpsServer({
      pgPool: pool,
      sessionSecret,
      productSessionSecret,
      qrSigningSecret,
      productRepository: repo,
      nodeEnv: 'test',
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const auth = (tok: string) => ({
      'content-type': 'application/json',
      authorization: `Bearer ${tok}`,
    });
    const login = async (email: string, password: string, tenantId?: string) => {
      const r = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(tenantId ? { email, password, tenantId } : { email, password }),
      });
      return {
        status: r.status,
        body: (await r.json()) as { token?: string; persistenceMode?: string; error?: string; user?: { tenantId: string } },
      };
    };

    try {
      const buyerA = await login(emails.buyerA, pws.buyerA);
      const agencyA = await login(emails.agencyA, pws.agencyA);
      const workerA1 = await login(emails.workerA1, pws.workerA1);
      const workerA2 = await login(emails.workerA2, pws.workerA2);
      const adminA = await login(emails.adminA, pws.adminA);
      const buyerB = await login(emails.buyerB, pws.buyerB);

      for (const l of [buyerA, agencyA, workerA1, workerA2, adminA, buyerB]) {
        assert.equal(l.status, 200);
        assert.equal(l.body.persistenceMode, 'postgres');
        assert.ok(l.body.token);
      }

      const payload = JSON.parse(
        Buffer.from(buyerA.body.token!.split('.')[0], 'base64url').toString('utf8')
      ) as { aud: string; typ: string };
      assert.equal(payload.aud, PRODUCT_TOKEN_AUDIENCE);
      assert.equal(payload.typ, PRODUCT_TOKEN_TYPE);

      // Durable product BUYER token refused by ADMIN-only payout route (RBAC, not a stateless bypass)
      const engineRes = await fetch(`${base}/api/payouts/claim`, {
        method: 'POST',
        headers: auth(buyerA.body.token!),
        body: JSON.stringify({ workerId: 'pg11' }),
      });
      assert.equal(engineRes.status, 403);

      // Create booking with idempotency
      const createRes = await fetch(`${base}/api/v1/bookings`, {
        method: 'POST',
        headers: { ...auth(buyerA.body.token!), 'idempotency-key': `pg11-book-${suffix}` },
        body: JSON.stringify({
          title: 'PG11 Gala Dinner',
          roleCode: 'BANQUET_SERVER',
          headcount: 2,
          propertyId: propertyAId,
          startsAt: new Date(Date.now() - 30 * 60_000).toISOString(),
          endsAt: new Date(Date.now() + 4 * 3600_000).toISOString(),
        }),
      });
      assert.equal(createRes.status, 201);
      const bookingId = ((await createRes.json()) as { booking: { id: string } }).booking.id;

      // Cross-tenant RLS isolation
      const tenantBGet = await fetch(`${base}/api/v1/bookings/${bookingId}`, {
        headers: auth(buyerB.body.token!),
      });
      assert.equal(tenantBGet.status, 404);

      // V14.29.8: Same-tenant cross-property BUYER isolation (list filter + GET/PATCH 403)
      const otherBuyerId = crypto.randomUUID();
      const otherPropertyId = crypto.randomUUID();
      const otherBuyerEmail = `pg12-buyer2-${suffix}@test.local`;
      const otherBuyerPw = `PgBuyer2!${suffix}`;
      await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
        await client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, 'BUYER', 'PG12 Buyer Other Property', $4, $5)`,
          [TENANT_A, otherBuyerId, otherBuyerEmail, otherPropertyId, hashPassword(otherBuyerPw)]
        );
      });
      const otherBuyer = await login(otherBuyerEmail, otherBuyerPw);
      assert.equal(otherBuyer.status, 200);

      const otherBuyerListRes = await fetch(`${base}/api/v1/bookings`, {
        headers: auth(otherBuyer.body.token!),
      });
      assert.equal(otherBuyerListRes.status, 200);
      const otherBuyerList = (await otherBuyerListRes.json()) as { items: Array<{ id: string }> };
      assert.equal(
        otherBuyerList.items.some((item) => item.id === bookingId),
        false,
        'Second BUYER at a different property must not see buyerA booking in list'
      );

      const otherBuyerGet = await fetch(`${base}/api/v1/bookings/${bookingId}`, {
        headers: auth(otherBuyer.body.token!),
      });
      assert.equal(otherBuyerGet.status, 403);
      assert.equal(((await otherBuyerGet.json()) as { error: string }).error, 'FORBIDDEN');

      const otherBuyerPatch = await fetch(`${base}/api/v1/bookings/${bookingId}`, {
        method: 'PATCH',
        headers: auth(otherBuyer.body.token!),
        body: JSON.stringify({ status: 'CANCELLED', expectedVersion: 1 }),
      });
      assert.equal(otherBuyerPatch.status, 403);
      assert.equal(((await otherBuyerPatch.json()) as { error: string }).error, 'FORBIDDEN');

      // P1-02: missing expectedVersion rejected with 400 EXPECTED_VERSION_REQUIRED
      const missingPatchVer = await fetch(`${base}/api/v1/bookings/${bookingId}`, {
        method: 'PATCH',
        headers: auth(buyerA.body.token!),
        body: JSON.stringify({ status: 'CANCELLED' }),
      });
      assert.equal(missingPatchVer.status, 400);
      assert.equal(((await missingPatchVer.json()) as { error: string }).error, 'EXPECTED_VERSION_REQUIRED');

      const missingAssignVer = await fetch(`${base}/api/v1/bookings/${bookingId}/assignments`, {
        method: 'PUT',
        headers: auth(agencyA.body.token!),
        body: JSON.stringify({ assignments: [{ seatNo: 1, workerId: workerA1Id }] }),
      });
      assert.equal(missingAssignVer.status, 400);
      assert.equal(((await missingAssignVer.json()) as { error: string }).error, 'EXPECTED_VERSION_REQUIRED');

      // P1-03: worker without agency_id rejected with 409 WORKER_NOT_ELIGIBLE
      const orphanWorkerId = crypto.randomUUID();
      await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
        await client.query(
          `INSERT INTO atithi_product_v1.workers (tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active)
           VALUES ($1, $2, NULL, NULL, 'Unlinked Worker', $3, true, true)`,
          [TENANT_A, orphanWorkerId, crypto.createHash('sha256').update(`+91888${suffix}`).digest('hex')]
        );
      });
      const orphanAssign = await fetch(`${base}/api/v1/bookings/${bookingId}/assignments`, {
        method: 'PUT',
        headers: auth(agencyA.body.token!),
        body: JSON.stringify({
          expectedVersion: 1,
          assignments: [{ seatNo: 1, workerId: orphanWorkerId }],
        }),
      });
      assert.equal(orphanAssign.status, 409);
      assert.equal(((await orphanAssign.json()) as { error: string }).error, 'WORKER_NOT_ELIGIBLE');

      // P1-03: non-ADMIN AGENCY cannot assign a worker owned by another agency -> 403 FORBIDDEN
      const rivalAgencyId = crypto.randomUUID();
      const rivalWorkerId = crypto.randomUUID();
      const rivalAgencyEmail = `pg12-rival-${suffix}@test.local`;
      const rivalAgencyPw = `PgRival!${suffix}`;
      await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
        await client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, 'AGENCY', 'PG12 Rival Agency', NULL, $4)`,
          [TENANT_A, rivalAgencyId, rivalAgencyEmail, hashPassword(rivalAgencyPw)]
        );
        await client.query(
          `INSERT INTO atithi_product_v1.workers (tenant_id, id, user_id, agency_id, display_name, phone_hash, verified, active)
           VALUES ($1, $2, NULL, $3, 'PG12 Rival Worker', $4, true, true)`,
          [
            TENANT_A,
            rivalWorkerId,
            rivalAgencyId,
            crypto.createHash('sha256').update(`+91777${suffix}`).digest('hex'),
          ]
        );
      });
      const rivalAgency = await login(rivalAgencyEmail, rivalAgencyPw);
      assert.equal(rivalAgency.status, 200);
      const crossAgencyAssign = await fetch(`${base}/api/v1/bookings/${bookingId}/assignments`, {
        method: 'PUT',
        headers: auth(rivalAgency.body.token!),
        body: JSON.stringify({
          expectedVersion: 1,
          assignments: [{ seatNo: 1, workerId: workerA1Id }],
        }),
      });
      assert.equal(crossAgencyAssign.status, 403);
      assert.equal(((await crossAgencyAssign.json()) as { error: string }).error, 'FORBIDDEN');

      // V14.29.9: Unassigned CANCELLED booking must be excluded from unrelated AGENCY list and detail (403)
      const cancelledBookRes = await fetch(`${base}/api/v1/bookings`, {
        method: 'POST',
        headers: { ...auth(buyerA.body.token!), 'idempotency-key': `pg12-cancel-${suffix}` },
        body: JSON.stringify({
          title: 'PG12 Cancelled Unassigned',
          roleCode: 'BANQUET_SERVER',
          headcount: 1,
          propertyId: propertyAId,
          startsAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
          endsAt: new Date(Date.now() + 6 * 3600_000).toISOString(),
        }),
      });
      assert.equal(cancelledBookRes.status, 201);
      const cancelledBookingId = ((await cancelledBookRes.json()) as { booking: { id: string } }).booking.id;
      const cancelRes = await fetch(`${base}/api/v1/bookings/${cancelledBookingId}`, {
        method: 'PATCH',
        headers: auth(buyerA.body.token!),
        body: JSON.stringify({ status: 'CANCELLED', expectedVersion: 1 }),
      });
      assert.equal(cancelRes.status, 200);
      const rivalCancelledList = (await (
        await fetch(`${base}/api/v1/bookings`, { headers: auth(rivalAgency.body.token!) })
      ).json()) as { items: Array<{ id: string }> };
      assert.equal(
        rivalCancelledList.items.some((item) => item.id === cancelledBookingId),
        false,
        'Unrelated AGENCY must not see unassigned CANCELLED booking in list'
      );
      const rivalCancelledGet = await fetch(`${base}/api/v1/bookings/${cancelledBookingId}`, {
        headers: auth(rivalAgency.body.token!),
      });
      assert.equal(rivalCancelledGet.status, 403);
      assert.equal(((await rivalCancelledGet.json()) as { error: string }).error, 'FORBIDDEN');

      // Assign workerA1 to seat 1
      const assignRes = await fetch(`${base}/api/v1/bookings/${bookingId}/assignments`, {
        method: 'PUT',
        headers: auth(agencyA.body.token!),
        body: JSON.stringify({
          expectedVersion: 1,
          assignments: [{ seatNo: 1, workerId: workerA1Id }],
        }),
      });
      assert.equal(assignRes.status, 200);
      const assignmentId = ((await assignRes.json()) as { assignments: Array<{ id: string }> }).assignments[0].id;

      // P1-01: Rival AGENCY supplying its OWN worker cannot overwrite booking roster containing agencyA's active assignment
      const rivalOverwrite = await fetch(`${base}/api/v1/bookings/${bookingId}/assignments`, {
        method: 'PUT',
        headers: auth(rivalAgency.body.token!),
        body: JSON.stringify({
          expectedVersion: 2,
          assignments: [{ seatNo: 1, workerId: rivalWorkerId }],
        }),
      });
      assert.equal(rivalOverwrite.status, 403);
      assert.equal(((await rivalOverwrite.json()) as { error: string }).error, 'FORBIDDEN');

      // P1-01: Rival AGENCY cannot PATCH status of agencyA's assignment
      const rivalPatchAsg = await fetch(`${base}/api/v1/assignments/${assignmentId}`, {
        method: 'PATCH',
        headers: auth(rivalAgency.body.token!),
        body: JSON.stringify({ status: 'DECLINED', expectedVersion: 1 }),
      });
      assert.equal(rivalPatchAsg.status, 403);
      assert.equal(((await rivalPatchAsg.json()) as { error: string }).error, 'FORBIDDEN');

      // P1-01: Rival AGENCY cannot issue gate-token for agencyA's assignment
      const rivalGateToken = await fetch(`${base}/api/v1/assignments/${assignmentId}/gate-token`, {
        method: 'POST',
        headers: auth(rivalAgency.body.token!),
        body: JSON.stringify({ purpose: 'CHECK_IN', ttlMs: 60_000 }),
      });
      assert.equal(rivalGateToken.status, 403);
      assert.equal(((await rivalGateToken.json()) as { error: string }).error, 'FORBIDDEN');

      // Cross-worker isolation
      const w2Get = await fetch(`${base}/api/v1/bookings/${bookingId}`, {
        headers: auth(workerA2.body.token!),
      });
      assert.equal(w2Get.status, 403);

      // Purpose-bound CHECK_OUT before CHECK_IN rejected 409 INVALID_CLOCK_SEQUENCE
      const earlyOutQr = (await (
        await fetch(`${base}/api/v1/assignments/${assignmentId}/gate-token`, {
          method: 'POST',
          headers: auth(buyerA.body.token!),
          body: JSON.stringify({ purpose: 'CHECK_OUT', ttlMs: 60_000 }),
        })
      ).json()) as { token: string };
      const earlyOutRes = await fetch(`${base}/api/v1/assignments/${assignmentId}/clock`, {
        method: 'POST',
        headers: auth(workerA1.body.token!),
        body: JSON.stringify({ token: earlyOutQr.token, action: 'CHECK_OUT' }),
      });
      assert.equal(earlyOutRes.status, 409);
      assert.equal(((await earlyOutRes.json()) as { error: string }).error, 'INVALID_CLOCK_SEQUENCE');

      // P1-05: CHECK_IN before ACCEPTED rejected 409 ASSIGNMENT_NOT_ACCEPTED
      const inQr = (await (
        await fetch(`${base}/api/v1/assignments/${assignmentId}/gate-token`, {
          method: 'POST',
          headers: auth(buyerA.body.token!),
          body: JSON.stringify({ purpose: 'CHECK_IN', ttlMs: 60_000 }),
        })
      ).json()) as { token: string };
      // P1-01: Rival AGENCY cannot clock attendance for agencyA's assignment
      const rivalClock = await fetch(`${base}/api/v1/assignments/${assignmentId}/clock`, {
        method: 'POST',
        headers: auth(rivalAgency.body.token!),
        body: JSON.stringify({ token: inQr.token, action: 'CHECK_IN' }),
      });
      assert.equal(rivalClock.status, 403);
      assert.equal(((await rivalClock.json()) as { error: string }).error, 'FORBIDDEN');

      const preAcceptIn = await fetch(`${base}/api/v1/assignments/${assignmentId}/clock`, {
        method: 'POST',
        headers: auth(workerA1.body.token!),
        body: JSON.stringify({ token: inQr.token, action: 'CHECK_IN' }),
      });
      assert.equal(preAcceptIn.status, 409);
      assert.equal(((await preAcceptIn.json()) as { error: string }).error, 'ASSIGNMENT_NOT_ACCEPTED');

      // P1-02: missing expectedVersion on PATCH /api/v1/assignments/:id -> 400 EXPECTED_VERSION_REQUIRED
      const missingAsgPatchVer = await fetch(`${base}/api/v1/assignments/${assignmentId}`, {
        method: 'PATCH',
        headers: auth(workerA1.body.token!),
        body: JSON.stringify({ status: 'ACCEPTED' }),
      });
      assert.equal(missingAsgPatchVer.status, 400);
      assert.equal(((await missingAsgPatchVer.json()) as { error: string }).error, 'EXPECTED_VERSION_REQUIRED');

      // Worker accepts assignment, then CHECK_IN succeeds
      const acceptRes = await fetch(`${base}/api/v1/assignments/${assignmentId}`, {
        method: 'PATCH',
        headers: auth(workerA1.body.token!),
        body: JSON.stringify({ status: 'ACCEPTED', expectedVersion: 1 }),
      });
      assert.equal(acceptRes.status, 200);

      const inRes = await fetch(`${base}/api/v1/assignments/${assignmentId}/clock`, {
        method: 'POST',
        headers: auth(workerA1.body.token!),
        body: JSON.stringify({ token: inQr.token, action: 'CHECK_IN' }),
      });
      assert.equal(inRes.status, 200);

      // P1-05: Fresh CHECK_IN QR cannot record duplicate CHECK_IN (UNIQUE tenant_id, assignment_id, event_type)
      const dupInQr = (await (
        await fetch(`${base}/api/v1/assignments/${assignmentId}/gate-token`, {
          method: 'POST',
          headers: auth(buyerA.body.token!),
          body: JSON.stringify({ purpose: 'CHECK_IN', ttlMs: 60_000 }),
        })
      ).json()) as { token: string };
      const dupInRes = await fetch(`${base}/api/v1/assignments/${assignmentId}/clock`, {
        method: 'POST',
        headers: auth(workerA1.body.token!),
        body: JSON.stringify({ token: dupInQr.token, action: 'CHECK_IN' }),
      });
      assert.equal(dupInRes.status, 409);
      assert.equal(((await dupInRes.json()) as { error: string }).error, 'DUPLICATE_ATTENDANCE_EVENT');

      // P1-06: Before CHECK_OUT, verifiedHeadcount is 0; after CHECK_OUT, stale rev 1 approval fails 409 STALE_REPORT_SNAPSHOT
      const preOutRep = (await (
        await fetch(`${base}/api/v1/bookings/${bookingId}/reports`, {
          method: 'POST',
          headers: auth(agencyA.body.token!),
          body: JSON.stringify({ notes: 'PG12 pre-checkout report' }),
        })
      ).json()) as { report: { id: string; verifiedHeadcount: number; evidenceFingerprint: string | null } };
      assert.equal(preOutRep.report.verifiedHeadcount, 0);
      assert.match(preOutRep.report.evidenceFingerprint ?? '', /^[0-9a-f]{64}$/);

      // P1-04: Approving report while CHECK_IN has no matching CHECK_OUT -> 409 UNRESOLVED_ATTENDANCE
      const unresolvedClose = await fetch(`${base}/api/v1/reports/${preOutRep.report.id}`, {
        method: 'PATCH',
        headers: auth(buyerA.body.token!),
        body: JSON.stringify({ status: 'APPROVED', notes: 'Should reject unresolved attendance' }),
      });
      assert.equal(unresolvedClose.status, 409);
      assert.equal(((await unresolvedClose.json()) as { error: string }).error, 'UNRESOLVED_ATTENDANCE');

      const outQr = (await (
        await fetch(`${base}/api/v1/assignments/${assignmentId}/gate-token`, {
          method: 'POST',
          headers: auth(buyerA.body.token!),
          body: JSON.stringify({ purpose: 'CHECK_OUT', ttlMs: 60_000 }),
        })
      ).json()) as { token: string };
      const outRes = await fetch(`${base}/api/v1/assignments/${assignmentId}/clock`, {
        method: 'POST',
        headers: auth(workerA1.body.token!),
        body: JSON.stringify({ token: outQr.token, action: 'CHECK_OUT' }),
      });
      assert.equal(outRes.status, 200);

      const staleSnapRes = await fetch(`${base}/api/v1/reports/${preOutRep.report.id}`, {
        method: 'PATCH',
        headers: auth(buyerA.body.token!),
        body: JSON.stringify({ status: 'APPROVED', notes: 'Stale pre-checkout report' }),
      });
      assert.equal(staleSnapRes.status, 409);
      assert.equal(((await staleSnapRes.json()) as { error: string }).error, 'STALE_REPORT_SNAPSHOT');

      const repRes = await fetch(`${base}/api/v1/bookings/${bookingId}/reports`, {
        method: 'POST',
        headers: auth(adminA.body.token!),
        body: JSON.stringify({ notes: 'PG12 admin report', verifiedHeadcount: 77 }),
      });
      assert.equal(repRes.status, 201);
      const repBody = (await repRes.json()) as {
        report: { id: string; verifiedHeadcount: number; notes: string | null; evidenceFingerprint: string | null };
      };
      assert.equal(repBody.report.verifiedHeadcount, 1);
      assert.match(repBody.report.evidenceFingerprint ?? '', /^[0-9a-f]{64}$/);
      assert.equal(repBody.report.notes, 'PG12 admin report');

      const selfApprove = await fetch(`${base}/api/v1/reports/${repBody.report.id}`, {
        method: 'PATCH',
        headers: auth(adminA.body.token!),
        body: JSON.stringify({ status: 'APPROVED', notes: 'Nope' }),
      });
      assert.equal(selfApprove.status, 403);
      assert.equal(((await selfApprove.json()) as { error: string }).error, 'SELF_APPROVAL_FORBIDDEN');

      // Mint fresh gate token before closing to verify P1-05 BOOKING_TERMINAL on clock
      const closedOutQr = (await (
        await fetch(`${base}/api/v1/assignments/${assignmentId}/gate-token`, {
          method: 'POST',
          headers: auth(buyerA.body.token!),
          body: JSON.stringify({ purpose: 'CHECK_OUT', ttlMs: 60_000 }),
        })
      ).json()) as { token: string };

      // P1-06: Dedicated evidence_fingerprint missing/null fails closed (409 STALE_REPORT_SNAPSHOT)
      const originalFp = repBody.report.evidenceFingerprint!;
      await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
        await client.query(
          `UPDATE atithi_product_v1.report_revisions SET evidence_fingerprint = NULL WHERE tenant_id = $1 AND id = $2`,
          [TENANT_A, repBody.report.id]
        );
      });
      const nullFpApprove = await fetch(`${base}/api/v1/reports/${repBody.report.id}`, {
        method: 'PATCH',
        headers: auth(buyerA.body.token!),
        body: JSON.stringify({ status: 'APPROVED', notes: 'Should fail on NULL fingerprint' }),
      });
      assert.equal(nullFpApprove.status, 409);
      assert.equal(((await nullFpApprove.json()) as { error: string }).error, 'STALE_REPORT_SNAPSHOT');
      await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
        await client.query(
          `UPDATE atithi_product_v1.report_revisions SET evidence_fingerprint = $3 WHERE tenant_id = $1 AND id = $2`,
          [TENANT_A, repBody.report.id, originalFp]
        );
      });

      const approveFinal = await fetch(`${base}/api/v1/reports/${repBody.report.id}`, {
        method: 'PATCH',
        headers: auth(buyerA.body.token!),
        body: JSON.stringify({ status: 'APPROVED', notes: 'PG12 approved' }),
      });
      assert.equal(approveFinal.status, 200);
      const approveFinalBody = (await approveFinal.json()) as {
        report: { notes: string | null; evidenceFingerprint: string | null };
        booking: { status: string };
      };
      assert.equal(approveFinalBody.booking.status, 'CLOSED');
      assert.equal(approveFinalBody.report.evidenceFingerprint, originalFp);
      assert.equal(approveFinalBody.report.notes, 'PG12 approved');

      // P1-05: future shift outside CHECK_IN window -> 409 OUTSIDE_ATTENDANCE_WINDOW
      const futureRes = await fetch(`${base}/api/v1/bookings`, {
        method: 'POST',
        headers: { ...auth(buyerA.body.token!), 'idempotency-key': `pg12-future-${suffix}` },
        body: JSON.stringify({
          title: 'PG12 Future Shift Window',
          roleCode: 'BANQUET_SERVER',
          headcount: 1,
          propertyId: propertyAId,
          startsAt: new Date(Date.now() + 5 * 3600_000).toISOString(),
          endsAt: new Date(Date.now() + 9 * 3600_000).toISOString(),
        }),
      });
      assert.equal(futureRes.status, 201);
      const futureBookingId = ((await futureRes.json()) as { booking: { id: string } }).booking.id;
      const futureAssignRes = await fetch(`${base}/api/v1/bookings/${futureBookingId}/assignments`, {
        method: 'PUT',
        headers: auth(agencyA.body.token!),
        body: JSON.stringify({
          expectedVersion: 1,
          assignments: [{ seatNo: 1, workerId: workerA1Id }],
        }),
      });
      assert.equal(futureAssignRes.status, 200);
      const futureAsg = ((await futureAssignRes.json()) as {
        assignments: Array<{ id: string; rowVersion: number }>;
      }).assignments[0];
      const futureAccept = await fetch(`${base}/api/v1/assignments/${futureAsg.id}`, {
        method: 'PATCH',
        headers: auth(workerA1.body.token!),
        body: JSON.stringify({ status: 'ACCEPTED', expectedVersion: futureAsg.rowVersion }),
      });
      assert.equal(futureAccept.status, 200);
      const futureQr = (await (
        await fetch(`${base}/api/v1/assignments/${futureAsg.id}/gate-token`, {
          method: 'POST',
          headers: auth(buyerA.body.token!),
          body: JSON.stringify({ purpose: 'CHECK_IN', ttlMs: 60_000 }),
        })
      ).json()) as { token: string };
      const outsideWinRes = await fetch(`${base}/api/v1/assignments/${futureAsg.id}/clock`, {
        method: 'POST',
        headers: auth(workerA1.body.token!),
        body: JSON.stringify({ token: futureQr.token, action: 'CHECK_IN' }),
      });
      assert.equal(outsideWinRes.status, 409);
      assert.equal(((await outsideWinRes.json()) as { error: string }).error, 'OUTSIDE_ATTENDANCE_WINDOW');

      const closedClock = await fetch(`${base}/api/v1/assignments/${assignmentId}/clock`, {
        method: 'POST',
        headers: auth(workerA1.body.token!),
        body: JSON.stringify({ token: closedOutQr.token, action: 'CHECK_OUT' }),
      });
      assert.equal(closedClock.status, 409);
      assert.equal(((await closedClock.json()) as { error: string }).error, 'BOOKING_TERMINAL');

      // P1-15: duplicate active email + password across tenants returns 409 TENANT_SELECTION_REQUIRED
      const sharedEmail = `pg12-shared-${suffix}@test.local`;
      const sharedPw = `PgShared!${suffix}`;
      await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
        await client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, 'ADMIN', 'PG12 Shared A', NULL, $4)`,
          [TENANT_A, crypto.randomUUID(), sharedEmail, hashPassword(sharedPw)]
        );
      });
      await withTenantTx(pool, { tenantId: TENANT_B, role: 'app_runtime' }, async (client) => {
        await client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, 'ADMIN', 'PG12 Shared B', NULL, $4)`,
          [TENANT_B, crypto.randomUUID(), sharedEmail, hashPassword(sharedPw)]
        );
      });
      const ambigLogin = await login(sharedEmail, sharedPw);
      assert.equal(ambigLogin.status, 409);
      assert.equal(ambigLogin.body.error, 'TENANT_SELECTION_REQUIRED');
      const scopedLogin = await login(sharedEmail, sharedPw, TENANT_B);
      assert.equal(scopedLogin.status, 200);
      assert.equal(scopedLogin.body.user?.tenantId, TENANT_B);

      // Self-resolution forbidden
      const disputeRes = await fetch(`${base}/api/v1/bookings/${bookingId}/disputes`, {
        method: 'POST',
        headers: auth(adminA.body.token!),
        body: JSON.stringify({ evidenceNote: 'PG11 admin dispute' }),
      });
      assert.equal(disputeRes.status, 201);
      const disp = ((await disputeRes.json()) as { dispute: { id: string; rowVersion: number } }).dispute;

      const missingDispVer = await fetch(`${base}/api/v1/disputes/${disp.id}`, {
        method: 'PATCH',
        headers: auth(adminA.body.token!),
        body: JSON.stringify({
          status: 'RESOLVED',
          resolutionNote: 'Missing version denied',
        }),
      });
      assert.equal(missingDispVer.status, 400);
      assert.equal(((await missingDispVer.json()) as { error: string }).error, 'EXPECTED_VERSION_REQUIRED');

      const selfResolve = await fetch(`${base}/api/v1/disputes/${disp.id}`, {
        method: 'PATCH',
        headers: auth(adminA.body.token!),
        body: JSON.stringify({
          status: 'RESOLVED',
          resolutionNote: 'Self-resolve denied',
          expectedVersion: disp.rowVersion,
        }),
      });
      assert.equal(selfResolve.status, 403);
      assert.equal(((await selfResolve.json()) as { error: string }).error, 'SELF_RESOLUTION_FORBIDDEN');

      // Durable session revocation
      const logoutRes = await fetch(`${base}/api/v1/auth/logout`, {
        method: 'POST',
        headers: auth(buyerA.body.token!),
      });
      assert.equal(logoutRes.status, 200);
      const afterLogout = await fetch(`${base}/api/v1/me`, {
        headers: auth(buyerA.body.token!),
      });
      assert.equal(afterLogout.status, 401);
      assert.equal(((await afterLogout.json()) as { error: string }).error, 'TOKEN_REVOKED');

    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
    }
  }
);

