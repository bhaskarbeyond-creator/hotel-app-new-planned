/**
 * AtithiOps Pack W20 — API Error Envelope, Bounded Rate Limiter & Fail-Closed Timeout Tests
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  TimeoutFailClosedError,
  evaluateSlidingWindowRateLimit,
  normalizeRequestId,
  toSafeErrorEnvelope,
  withTimeoutFailClosed,
} from './v4ErrorRecoveryContract.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

test('[W20-ERR-01] toSafeErrorEnvelope maps all mandatory PostgreSQL SQLSTATE codes cleanly', () => {
  const cases = [
    { pgCode: '23505', status: 409, code: 'CONFLICT', retryable: false },
    { pgCode: '23503', status: 400, code: 'INVALID_REFERENCE', retryable: false },
    { pgCode: '23514', status: 422, code: 'CHECK_VIOLATION', retryable: false },
    { pgCode: '42501', status: 403, code: 'FORBIDDEN', retryable: false },
    { pgCode: '53300', status: 503, code: 'DB_UNAVAILABLE', retryable: true },
    { pgCode: '08006', status: 503, code: 'DB_UNAVAILABLE', retryable: true },
  ] as const;

  for (const c of cases) {
    const reqId = `req-sql-${c.pgCode}`;
    const err = Object.assign(new Error(`raw postgres error for ${c.pgCode}`), {
      code: c.pgCode,
      table: 'atithi_v14.worker_payout_profiles',
      constraint: 'chk_sensitive_constraint_name',
      detail: 'Key (tenant_id, worker_id)=(t1, w1) already exists.',
    });

    const env = toSafeErrorEnvelope(err, reqId);
    assert.equal(env.status, c.status, `SQLSTATE ${c.pgCode} status`);
    assert.equal(env.code, c.code, `SQLSTATE ${c.pgCode} code`);
    assert.equal(env.retryable, c.retryable, `SQLSTATE ${c.pgCode} retryable`);
    assert.equal(env.requestId, reqId);
    assert.equal(env.body.ok, false);
    assert.equal(env.body.code, c.code);
    assert.equal(env.body.requestId, reqId);
    assert.equal(env.body.retryable, c.retryable);
    assert.ok(env.message.length > 0);
  }

  // Wrapped cause SQLSTATE is also mapped accurately
  const wrapped = new Error('Wrapper error', { cause: { code: '23505' } });
  const wrappedEnv = toSafeErrorEnvelope(wrapped, 'req-wrapped-23505');
  assert.equal(wrappedEnv.status, 409);
  assert.equal(wrappedEnv.code, 'CONFLICT');

  // Unknown errors fail closed to 500 INTERNAL_ERROR without leaking error messages
  const unknownEnv = toSafeErrorEnvelope(new Error('boom SQL internal detail'), 'req-unknown');
  assert.equal(unknownEnv.status, 500);
  assert.equal(unknownEnv.code, 'INTERNAL_ERROR');
  assert.equal(unknownEnv.retryable, false);
});

test('[W20-ERR-02] toSafeErrorEnvelope strips ALL SQL text, table/constraint names, stack traces, and secret env values', () => {
  const secretToken = 'SESSION_SECRET=atithi_fixture_secret_value_99887766';
  const dbDsn = 'postgres://admin:fixturepass@pg16.internal:5432/atithi_prod';
  const rawSql = 'SELECT id, pan_hash FROM atithi_v14.worker_kyc_profiles WHERE worker_id = $1';
  const tableName = 'worker_kyc_profiles';
  const constraintName = 'uq_worker_kyc_pan_hash';

  for (const code of ['23505', '23503', '23514', '42501', '53300', '08006', '99999']) {
    const dirtyErr = Object.assign(
      new Error(`Failure executing ${rawSql} with ${secretToken} on ${dbDsn} constraint "${constraintName}"`),
      {
        code,
        table: tableName,
        constraint: constraintName,
        schema: 'atithi_v14',
        detail: `Failing row on ${tableName} (${constraintName}): ${dbDsn}`,
        hint: `Check ${secretToken}`,
        internalQuery: rawSql,
        stack: `Error: ${rawSql}\n    at Pool.query (/app/server/productPgRepository.ts:42:11)`,
      }
    );

    const envelope = toSafeErrorEnvelope(dirtyErr, 'req-leak-check-1');
    const serialized = JSON.stringify(envelope);

    assert.equal(serialized.includes(rawSql), false, `SQL leaked for code=${code}`);
    assert.equal(serialized.includes('SELECT '), false, `SQL keyword leaked for code=${code}`);
    assert.equal(serialized.includes(tableName), false, `Table name leaked for code=${code}`);
    assert.equal(serialized.includes(constraintName), false, `Constraint leaked for code=${code}`);
    assert.equal(serialized.includes('atithi_v14'), false, `Schema leaked for code=${code}`);
    assert.equal(serialized.includes('Pool.query'), false, `Stack frame leaked for code=${code}`);
    assert.equal(serialized.includes(secretToken), false, `Secret leaked for code=${code}`);
    assert.equal(serialized.includes(dbDsn), false, `DSN leaked for code=${code}`);
  }

  // Dirty or missing requestId falls back to safe generated UUID
  const dirtyReqEnv = toSafeErrorEnvelope(
    new Error('oops'),
    'bad\nSELECT * FROM users; postgres://root:pw@localhost/db'
  );
  assert.match(dirtyReqEnv.requestId, /^[0-9a-f-]{36}$/i);
  assert.equal(normalizeRequestId('req_ok-123.abc'), 'req_ok-123.abc');
});

test('[W20-RL-01] evaluateSlidingWindowRateLimit enforces hits, computes retryAfterSec, resets after window, and prunes stale buckets', () => {
  const buckets = new Map<string, number[]>();
  const windowMs = 10_000;
  const limit = 3;

  // Fill budget cleanly within window
  const h1 = evaluateSlidingWindowRateLimit({ key: 'ip:10.0.0.1', limit, windowMs, nowMs: 1_000, buckets });
  assert.deepEqual(h1, { allowed: true, remaining: 2, retryAfterSec: 0 });

  const h2 = evaluateSlidingWindowRateLimit({ key: 'ip:10.0.0.1', limit, windowMs, nowMs: 2_500, buckets });
  assert.deepEqual(h2, { allowed: true, remaining: 1, retryAfterSec: 0 });

  const h3 = evaluateSlidingWindowRateLimit({ key: 'ip:10.0.0.1', limit, windowMs, nowMs: 4_000, buckets });
  assert.deepEqual(h3, { allowed: true, remaining: 0, retryAfterSec: 0 });

  // 4th hit at t=5_200 must be blocked; oldest hit at 1_000 expires at 11_000 -> wait 5_800ms => 6s
  const blocked = evaluateSlidingWindowRateLimit({
    key: 'ip:10.0.0.1',
    limit,
    windowMs,
    nowMs: 5_200,
    buckets,
  });
  assert.deepEqual(blocked, { allowed: false, remaining: 0, retryAfterSec: 6 });

  // Add stale noise keys to verify automatic expired-bucket pruning prevents memory leak
  for (let i = 0; i < 25; i += 1) {
    evaluateSlidingWindowRateLimit({
      key: `stale-client-${i}`,
      limit,
      windowMs,
      nowMs: 5_500,
      buckets,
    });
  }
  assert.equal(buckets.size, 26);

  // Advance past 1_000 + 10_000 = 11_000 for ip:10.0.0.1 while stale-client-* is still active at 11_000
  const recovered = evaluateSlidingWindowRateLimit({
    key: 'ip:10.0.0.1',
    limit,
    windowMs,
    nowMs: 11_000,
    buckets,
  });
  assert.deepEqual(recovered, { allowed: true, remaining: 0, retryAfterSec: 0 });

  // Advance past 5_500 + 10_000 + 100 = 15_600: ALL stale-client-* keys expire and are pruned!
  // ip:10.0.0.1 still holds its t=11_000 hit until t=21_000.
  const postExpiry = evaluateSlidingWindowRateLimit({
    key: 'fresh-client',
    limit,
    windowMs,
    nowMs: 15_600,
    buckets,
  });
  assert.deepEqual(postExpiry, { allowed: true, remaining: 2, retryAfterSec: 0 });
  assert.equal(buckets.has('stale-client-0'), false);
  assert.equal(buckets.has('ip:10.0.0.1'), true);
  assert.equal(buckets.size, 2);

  // Advance to 21_000: cutoff=11_000 prunes ip:10.0.0.1's t=11_000 hit as well
  const postIpExpiry = evaluateSlidingWindowRateLimit({
    key: 'fresh-client',
    limit,
    windowMs,
    nowMs: 21_000,
    buckets,
  });
  assert.deepEqual(postIpExpiry, { allowed: true, remaining: 1, retryAfterSec: 0 });
  assert.equal(buckets.has('ip:10.0.0.1'), false);
  assert.equal(buckets.size, 1);

  // Bounded maxBuckets eviction guards against key-rotation flooding within same window
  const cappedBuckets = new Map<string, number[]>();
  for (let i = 0; i < 10; i += 1) {
    evaluateSlidingWindowRateLimit({
      key: `flood-${i}`,
      limit: 5,
      windowMs,
      nowMs: 20_000 + i,
      buckets: cappedBuckets,
      maxBuckets: 4,
    });
  }
  assert.equal(cappedBuckets.size, 4);
});

test('[W20-TMO-01] withTimeoutFailClosed resolves before deadline, aborts hung calls with 503/504, and propagates real errors', async () => {
  // Fast resolution returns result without triggering abort
  let sawAbortedFast = false;
  const okVal = await withTimeoutFailClosed(async (signal) => {
    sawAbortedFast = signal.aborted;
    return 'healthy-db-row';
  }, 200, 'DB_UNAVAILABLE');
  assert.equal(okVal, 'healthy-db-row');
  assert.equal(sawAbortedFast, false);

  // Hung call triggers abort and fails closed with 503 when fallbackCode=DB_UNAVAILABLE
  let aborted503 = false;
  await assert.rejects(
    () =>
      withTimeoutFailClosed(
        (signal) =>
          new Promise((_resolve) => {
            signal.addEventListener('abort', () => {
              aborted503 = true;
            });
          }),
        20,
        'DB_UNAVAILABLE'
      ),
    (err: unknown) => {
      assert.ok(err instanceof TimeoutFailClosedError);
      assert.equal(err.status, 503);
      assert.equal(err.code, 'DB_UNAVAILABLE');
      const env = toSafeErrorEnvelope(err, 'req-tmo-503');
      assert.equal(env.status, 503);
      assert.equal(env.code, 'DB_UNAVAILABLE');
      assert.equal(env.retryable, true);
      return true;
    }
  );
  assert.equal(aborted503, true);

  // Hung call with default / GATEWAY_TIMEOUT fails closed with 504
  await assert.rejects(
    () => withTimeoutFailClosed(() => new Promise(() => undefined), 20, 'GATEWAY_TIMEOUT'),
    (err: unknown) => {
      assert.ok(err instanceof TimeoutFailClosedError);
      assert.equal(err.status, 504);
      assert.equal(err.code, 'GATEWAY_TIMEOUT');
      const env = toSafeErrorEnvelope(err, 'req-tmo-504');
      assert.equal(env.status, 504);
      assert.equal(env.code, 'GATEWAY_TIMEOUT');
      return true;
    }
  );

  // Non-positive timeoutMs fails closed immediately
  await assert.rejects(
    () => withTimeoutFailClosed(async () => 'should-not-run', 0, 'SERVICE_UNAVAILABLE'),
    (err: unknown) => err instanceof TimeoutFailClosedError && err.status === 503
  );

  // Non-timeout operational errors are forwarded directly (never swallowed)
  const pgErr = Object.assign(new Error('duplicate key constraint uq_secret'), { code: '23505' });
  await assert.rejects(
    () =>
      withTimeoutFailClosed(async () => {
        throw pgErr;
      }, 200, 'DB_UNAVAILABLE'),
    (err: unknown) => err === pgErr
  );
});

test('[W20-HYGIENE-01] Module contains zero privileged role strings and zero empty catch error swallowing', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'server', 'v4ErrorRecoveryContract.ts'), 'utf8');
  const forbiddenRoleWord = ['SYS', 'TEM'].join('');
  assert.equal(
    new RegExp(`\\b${forbiddenRoleWord}\\b`, 'i').test(src),
    false,
    `Must contain zero ${forbiddenRoleWord} role references`
  );
  assert.equal(
    /\.catch\s*\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/.test(src),
    false,
    'Must never swallow errors with .catch(() => {})'
  );
});
