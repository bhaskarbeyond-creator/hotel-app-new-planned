/**
 * AtithiOps V4 — Pack W78 Contract Suite: Financial ₹0 Worker Fee Outbox Guard
 *
 * Verifies:
 *  1. Backward compatibility for existing valid direct-bank DBT payloads (`workerFeePaise === 0`, `mode === 'DBT'`).
 *  2. Explicit `workerFeePaise: 0` and `mode: 'DBT' | 'DIRECT_BANK'` preservation across all state transitions.
 *  3. Rejection of non-zero fee injection, negative/zero/float/NaN/non-safe amounts, and worker-wallet channels or modes.
 *  4. Fail-closed protection against tampered in-flight `PayoutOutboxJob` objects during dispatch/settlement.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALLOWED_DBT_CHANNELS,
  ALLOWED_DBT_MODES,
  claimOutboxJobForDispatch,
  createOutboxJob,
  recordOutboxFailure,
  recordOutboxSuccess,
  type DbtPayoutChannel,
  type DbtPayoutMode,
  type PayoutOutboxJob,
} from '../src/domain/payoutOutbox';

const T0 = 1_766_896_200_000;
const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

test('[W78-01] Direct-bank DBT payloads remain backward-compatible and lock workerFeePaise === 0 across lifecycle', () => {
  for (const channel of ALLOWED_DBT_CHANNELS) {
    // Legacy payload without workerFeePaise or mode defaults cleanly to workerFeePaise: 0 & mode: 'DBT'
    const legacyCompatible = createOutboxJob({
      id: `JOB-LEGACY-${channel}`,
      tenantId: '11111111-1111-4111-8111-111111111111',
      idempotencyKey: `IDEMP-LEGACY-${channel}`,
      amountPaise: 145_000,
      channel,
      nowMs: T0,
    });
    assert.equal(legacyCompatible.workerFeePaise, 0);
    assert.equal(legacyCompatible.mode, 'DBT');
    assert.equal(legacyCompatible.channel, channel);
    assert.equal(legacyCompatible.amountPaise, 145_000);
    assert.equal(legacyCompatible.status, 'PENDING');
  }

  for (const mode of ALLOWED_DBT_MODES) {
    const explicitJob = createOutboxJob({
      id: `JOB-EXPLICIT-${mode}`,
      tenantId: '11111111-1111-4111-8111-111111111111',
      idempotencyKey: `IDEMP-EXPLICIT-${mode}`,
      amountPaise: 90_000,
      workerFeePaise: 0,
      channel: 'UPI',
      mode,
      nowMs: T0,
      maxAttempts: 2,
    });
    assert.equal(explicitJob.workerFeePaise, 0);
    assert.equal(explicitJob.mode, mode);

    const claim1 = claimOutboxJobForDispatch(explicitJob, T0);
    assert.equal(claim1.ok, true);
    assert.equal(claim1.job.workerFeePaise, 0);

    const retryWait = recordOutboxFailure(claim1.job, 'NPCI_TIMEOUT', T0 + 1_000);
    assert.equal(retryWait.status, 'RETRY_WAIT');
    assert.equal(retryWait.workerFeePaise, 0);

    const claim2 = claimOutboxJobForDispatch(retryWait, retryWait.nextAttemptAtMs);
    assert.equal(claim2.ok, true);
    assert.equal(claim2.job.workerFeePaise, 0);

    const settled = recordOutboxSuccess(claim2.job, 'UTR202612300001', retryWait.nextAttemptAtMs + 5_000);
    assert.equal(settled.status, 'SUCCEEDED');
    assert.equal(settled.workerFeePaise, 0);
    assert.equal(settled.mode, mode);
  }
});

test('[W78-02] Rejects any non-zero, negative, float, NaN, or injected workerFeePaise', () => {
  const badFees: unknown[] = [
    1,
    100,
    -1,
    0.5,
    -0.01,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    null,
    '0',
    '1',
    true,
    {},
    [],
  ];

  for (const workerFeePaise of badFees) {
    assert.throws(
      () =>
        createOutboxJob({
          id: 'JOB-BAD-FEE',
          tenantId: '11111111-1111-4111-8111-111111111111',
          idempotencyKey: `IDEMP-FEE-${String(workerFeePaise)}`,
          amountPaise: 50_000,
          workerFeePaise: workerFeePaise as 0,
          channel: 'IMPS',
          nowMs: T0,
        }),
      (err: unknown) =>
        err instanceof RangeError && /ZERO_WORKER_FEE_INVARIANT_VIOLATED/.test(err.message),
      `Expected non-zero/invalid workerFeePaise (${String(workerFeePaise)}) to be rejected`
    );
  }
});

test('[W78-03] Rejects negative, zero, float, NaN, overflowing, and non-numeric amountPaise', () => {
  const badAmounts: unknown[] = [
    0,
    -1,
    -100_000,
    12.5,
    0.01,
    -0.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
    '50000',
    null,
    undefined,
  ];

  for (const amountPaise of badAmounts) {
    assert.throws(
      () =>
        createOutboxJob({
          id: 'JOB-BAD-AMT',
          tenantId: '11111111-1111-4111-8111-111111111111',
          idempotencyKey: `IDEMP-AMT-${String(amountPaise)}`,
          amountPaise: amountPaise as number,
          workerFeePaise: 0,
          channel: 'NEFT',
          nowMs: T0,
        }),
      RangeError,
      `Expected invalid amountPaise (${String(amountPaise)}) to be rejected`
    );
  }
});

test('[W78-04] Rejects worker-wallet channels and wallet/non-DBT modes', () => {
  const badChannels: unknown[] = [
    'WALLET',
    'WORKER_WALLET',
    'IN_APP_WALLET',
    'ESCROW_WALLET',
    'PREPAID_WALLET',
    'wallet',
    'CASH',
    'upi',
    '',
    null,
    123,
  ];

  for (const channel of badChannels) {
    assert.throws(
      () =>
        createOutboxJob({
          id: 'JOB-BAD-CHANNEL',
          tenantId: '11111111-1111-4111-8111-111111111111',
          idempotencyKey: `IDEMP-CH-${String(channel)}`,
          amountPaise: 75_000,
          workerFeePaise: 0,
          channel: channel as DbtPayoutChannel,
          nowMs: T0,
        }),
      (err: unknown) => {
        if (!(err instanceof RangeError)) return false;
        if (String(channel).toUpperCase().includes('WALLET')) {
          return /WORKER_WALLET_PROHIBITED/.test(err.message);
        }
        return true;
      },
      `Expected forbidden channel (${String(channel)}) to be rejected`
    );
  }

  const badModes: unknown[] = [
    'WALLET',
    'WORKER_WALLET',
    'IN_APP_WALLET',
    'PREPAID_WALLET',
    'wallet',
    'CASH',
    'dbt',
    '',
    null,
    42,
  ];

  for (const mode of badModes) {
    assert.throws(
      () =>
        createOutboxJob({
          id: 'JOB-BAD-MODE',
          tenantId: '11111111-1111-4111-8111-111111111111',
          idempotencyKey: `IDEMP-MODE-${String(mode)}`,
          amountPaise: 75_000,
          workerFeePaise: 0,
          channel: 'BANK_TRANSFER',
          mode: mode as DbtPayoutMode,
          nowMs: T0,
        }),
      (err: unknown) => {
        if (!(err instanceof RangeError)) return false;
        if (String(mode).toUpperCase().includes('WALLET')) {
          return /WORKER_WALLET_PROHIBITED/.test(err.message);
        }
        return true;
      },
      `Expected forbidden mode (${String(mode)}) to be rejected`
    );
  }
});

test('[W78-05] In-flight dispatch and settlement fail closed on tampered fee, amount, or wallet fields + hygiene', () => {
  const validPending = createOutboxJob({
    id: 'JOB-TAMPER-1',
    tenantId: '11111111-1111-4111-8111-111111111111',
    idempotencyKey: 'IDEMP-TAMPER-1',
    amountPaise: 60_000,
    workerFeePaise: 0,
    channel: 'UPI',
    mode: 'DBT',
    nowMs: T0,
  });

  const tamperedFeePending = {
    ...validPending,
    workerFeePaise: 1,
  } as unknown as PayoutOutboxJob;
  assert.throws(() => claimOutboxJobForDispatch(tamperedFeePending, T0), RangeError);

  const tamperedWalletPending = {
    ...validPending,
    channel: 'WORKER_WALLET',
  } as unknown as PayoutOutboxJob;
  assert.throws(() => claimOutboxJobForDispatch(tamperedWalletPending, T0), RangeError);

  const dispatched = claimOutboxJobForDispatch(validPending, T0).job;

  const tamperedModeDispatched = {
    ...dispatched,
    mode: 'WALLET',
  } as unknown as PayoutOutboxJob;
  assert.throws(
    () => recordOutboxSuccess(tamperedModeDispatched, 'UTR202612300002', T0 + 1_000),
    RangeError
  );

  const tamperedAmountDispatched = {
    ...dispatched,
    amountPaise: 60_000.25,
  } as unknown as PayoutOutboxJob;
  assert.throws(
    () => recordOutboxFailure(tamperedAmountDispatched, 'TIMEOUT', T0 + 1_000),
    RangeError
  );

  // Static workspace hygiene on src/domain/payoutOutbox.ts
  const src = readFileSync(path.join(WORKSPACE_ROOT, 'src/domain/payoutOutbox.ts'), 'utf8');
  assert.equal(/\bSYSTEM\b/.test(src), false);
  assert.equal(/vizag\s+pilot/i.test(src), false);
  assert.equal(/(?:^|[\s"'`])dark:[a-zA-Z0-9_[\]#/.-]+/.test(src), false);
});
