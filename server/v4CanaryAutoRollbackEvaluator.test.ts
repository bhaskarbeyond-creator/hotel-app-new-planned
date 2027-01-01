import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CanaryRollbackEvaluatorError,
  evaluateCanaryHealthAndRollback,
  type CanaryEvaluationInput,
} from './v4CanaryAutoRollbackEvaluator';

const EVAL_TIME = '2027-04-01T14:30:00.000Z';

function healthyInput(
  overrides: Partial<CanaryEvaluationInput> = {}
): CanaryEvaluationInput {
  return {
    deploymentId: 'dep_vizag_api_042',
    serviceName: 'atithiops-v4-api',
    releaseSha: 'b03b9d8f12aa34cc',
    requestedByRole: 'ADMIN',
    evaluatedAtUtcIso: EVAL_TIME,
    baseline: {
      sampleSize: 1500,
      errorRateBps: 15,
      p95LatencyMs: 210,
      p99LatencyMs: 420,
      http5xxCount: 2,
      auth401SpikeRatio: 1.0,
      dbPoolExhaustionCount: 0,
    },
    canary: {
      sampleSize: 450,
      errorRateBps: 18,
      p95LatencyMs: 225,
      p99LatencyMs: 440,
      http5xxCount: 1,
      auth401SpikeRatio: 1.1,
      dbPoolExhaustionCount: 0,
    },
    promotionApproval: {
      approverRole: 'ADMIN',
      mfaVerified: true,
      makerUserId: 'adm_release_maker',
      checkerUserId: 'adm_sre_checker',
      approvedAtUtcIso: '2027-04-01T14:25:00.000Z',
    },
    ...overrides,
  };
}

test('1. Healthy canary with sufficient samples and valid ADMIN MFA step-up emits PROMOTE', () => {
  const res = evaluateCanaryHealthAndRollback(healthyInput());
  assert.equal(res.verdict, 'PROMOTE');
  assert.equal(res.shouldPromote, true);
  assert.equal(res.shouldRollback, false);
  assert.deepEqual(res.rollbackTriggers, []);
  assert.deepEqual(res.holdReasons, []);
});

test('2. Insufficient sample size fails closed to HOLD without premature promotion', () => {
  const res = evaluateCanaryHealthAndRollback(
    healthyInput({
      canary: {
        ...healthyInput().canary,
        sampleSize: 75,
      },
    })
  );
  assert.equal(res.verdict, 'HOLD');
  assert.equal(res.shouldPromote, false);
  assert.equal(res.shouldRollback, false);
  assert.deepEqual(res.holdReasons, ['INSUFFICIENT_SAMPLE_SIZE']);
});

test('3. Error-rate SLO breach triggers immediate AUTO_ROLLBACK', () => {
  const res = evaluateCanaryHealthAndRollback(
    healthyInput({
      canary: {
        ...healthyInput().canary,
        errorRateBps: 140, // 1.40% > 1.00% threshold & > +0.50% delta
      },
    })
  );
  assert.equal(res.verdict, 'AUTO_ROLLBACK');
  assert.equal(res.shouldRollback, true);
  assert.equal(res.shouldPromote, false);
  assert.deepEqual(res.rollbackTriggers, ['ERROR_RATE_SLO_BREACH']);
});

test('4. p95 latency regression triggers AUTO_ROLLBACK', () => {
  const res = evaluateCanaryHealthAndRollback(
    healthyInput({
      canary: {
        ...healthyInput().canary,
        p95LatencyMs: 360, // > 1.5x baseline (210 * 1.5 = 315ms)
      },
    })
  );
  assert.equal(res.verdict, 'AUTO_ROLLBACK');
  assert.deepEqual(res.rollbackTriggers, ['P95_LATENCY_SLO_BREACH']);
});

test('5. DB pool exhaustion > 0 triggers instant AUTO_ROLLBACK even when sample size is small', () => {
  const res = evaluateCanaryHealthAndRollback(
    healthyInput({
      canary: {
        ...healthyInput().canary,
        sampleSize: 12,
        dbPoolExhaustionCount: 1,
      },
    })
  );
  assert.equal(res.verdict, 'AUTO_ROLLBACK');
  assert.equal(res.shouldRollback, true);
  assert.deepEqual(res.rollbackTriggers, ['DB_POOL_EXHAUSTION_BREACH']);
});

test('6. Auth 401 spike triggers AUTO_ROLLBACK with AUTH_401_SPIKE_BREACH', () => {
  const res = evaluateCanaryHealthAndRollback(
    healthyInput({
      canary: {
        ...healthyInput().canary,
        auth401SpikeRatio: 3.4,
      },
    })
  );
  assert.equal(res.verdict, 'AUTO_ROLLBACK');
  assert.deepEqual(res.rollbackTriggers, ['AUTH_401_SPIKE_BREACH']);
});

test('7. Missing MFA, non-ADMIN/SYSTEM/OPERATOR approver, and maker===checker fail closed', () => {
  for (const role of ['SYSTEM', 'OPERATOR', 'BUYER', 'AGENCY', 'WORKER']) {
    assert.throws(
      () =>
        evaluateCanaryHealthAndRollback(
          healthyInput({
            promotionApproval: {
              ...healthyInput().promotionApproval!,
              approverRole: role,
            },
          })
        ),
      (err) =>
        err instanceof CanaryRollbackEvaluatorError &&
        err.code === 'UNAUTHORIZED_APPROVER_ROLE'
    );
  }

  assert.throws(
    () =>
      evaluateCanaryHealthAndRollback(
        healthyInput({
          promotionApproval: {
            ...healthyInput().promotionApproval!,
            mfaVerified: false,
          },
        })
      ),
    (err) =>
      err instanceof CanaryRollbackEvaluatorError &&
      err.code === 'APPROVAL_MFA_REQUIRED'
  );

  assert.throws(
    () =>
      evaluateCanaryHealthAndRollback(
        healthyInput({
          promotionApproval: {
            ...healthyInput().promotionApproval!,
            makerUserId: 'Adm_Same',
            checkerUserId: 'adm_same',
          },
        })
      ),
    (err) =>
      err instanceof CanaryRollbackEvaluatorError &&
      err.code === 'MAKER_CHECKER_VIOLATION'
  );
});

test('8. NaN, negative metrics, string-booleans, pipe chars in IDs, and impossible dates fail closed', () => {
  assert.throws(
    () =>
      evaluateCanaryHealthAndRollback(
        healthyInput({
          canary: {
            ...healthyInput().canary,
            p95LatencyMs: Number.NaN,
          },
        })
      ),
    (err) =>
      err instanceof CanaryRollbackEvaluatorError &&
      err.code === 'INVALID_TELEMETRY_METRIC'
  );

  assert.throws(
    () =>
      evaluateCanaryHealthAndRollback(
        healthyInput({
          canary: {
            ...healthyInput().canary,
            errorRateBps: -5,
          },
        })
      ),
    (err) =>
      err instanceof CanaryRollbackEvaluatorError &&
      err.code === 'INVALID_TELEMETRY_METRIC'
  );

  assert.throws(
    () =>
      evaluateCanaryHealthAndRollback(
        healthyInput({
          promotionApproval: {
            ...healthyInput().promotionApproval!,
            mfaVerified: 'true' as unknown as boolean,
          },
        })
      ),
    (err) =>
      err instanceof CanaryRollbackEvaluatorError &&
      err.code === 'INVALID_BOOLEAN_FLAG'
  );

  assert.throws(
    () =>
      evaluateCanaryHealthAndRollback(
        healthyInput({
          deploymentId: 'dep|injected',
        })
      ),
    (err) =>
      err instanceof CanaryRollbackEvaluatorError &&
      err.code === 'INVALID_IDENTIFIER'
  );

  assert.throws(
    () =>
      evaluateCanaryHealthAndRollback(
        healthyInput({
          evaluatedAtUtcIso: '2027-02-29T10:00:00.000Z',
        })
      ),
    (err) =>
      err instanceof CanaryRollbackEvaluatorError &&
      err.code === 'INVALID_TIMESTAMP'
  );
});

test('9. Object.hasOwn prototype-key safety handles __proto__/constructor labels and rejects prototype-inherited metrics', () => {
  const safeLabels = JSON.parse(
    '{"__proto__":"canary_ring","constructor":"region_ap"}'
  ) as Record<string, string>;

  const res = evaluateCanaryHealthAndRollback(
    healthyInput({ labels: safeLabels })
  );
  assert.equal(res.verdict, 'PROMOTE');
  assert.equal(res.sanitizedLabelsCount, 2);

  // Snapshot whose fields are only on its prototype (not own properties) must be rejected fail-closed.
  const inheritedOnlyCanary = Object.create(healthyInput().canary);
  assert.throws(
    () =>
      evaluateCanaryHealthAndRollback(
        healthyInput({
          canary: inheritedOnlyCanary,
        })
      ),
    (err) =>
      err instanceof CanaryRollbackEvaluatorError &&
      err.code === 'MISSING_REQUIRED_FIELD'
  );
});

test('10. Decision receipt SHA-256 hash is deterministic and sensitive to telemetry/verdict changes', () => {
  const r1 = evaluateCanaryHealthAndRollback(healthyInput());
  const r2 = evaluateCanaryHealthAndRollback(healthyInput());
  const r3 = evaluateCanaryHealthAndRollback(
    healthyInput({
      canary: {
        ...healthyInput().canary,
        p95LatencyMs: 226,
      },
    })
  );

  assert.match(r1.decisionReceiptSha256, /^[0-9a-f]{64}$/);
  assert.equal(r1.decisionReceiptSha256, r2.decisionReceiptSha256);
  assert.notEqual(r1.decisionReceiptSha256, r3.decisionReceiptSha256);
});

// ── R-tests: AI Studio audit (dd17e4a) ──
test('R1 clock value 24:00 is rejected, not rolled into the next day (P2)', () => {
  assert.throws(
    () => evaluateCanaryHealthAndRollback(healthyInput({ evaluatedAtUtcIso: '2027-04-01T24:00:00Z' })),
    (e: unknown) => e instanceof CanaryRollbackEvaluatorError && (e as CanaryRollbackEvaluatorError).code === 'INVALID_TIMESTAMP',
  );
});
