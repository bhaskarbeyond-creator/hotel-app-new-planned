import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_SLO_THRESHOLDS,
  SloEvaluationError,
  evaluateSloAndAlerts,
  type SloTelemetrySnapshot,
} from './v4SloAndAlertThresholds';

function healthySnapshot(overrides: Partial<SloTelemetrySnapshot> = {}): SloTelemetrySnapshot {
  return {
    apiP95Ms: 140,
    apiP99Ms: 420,
    errors5xx: 1,
    totalRequests: 1000,
    pgPoolActiveConnections: 8,
    pgPoolMaxConnections: 20,
    pgPoolWaitingCount: 0,
    webhookDeadLetterCount: 0,
    workerFeePaise: 0n,
    workerFeeViolations: 0,
    payoutChannel: 'DIRECT_BANK_DBT',
    ...overrides,
  };
}

test('[V4-SLO-01] Healthy telemetry and exact budget boundaries pass with overallSeverity OK and zero alerts', () => {
  const nominal = evaluateSloAndAlerts(healthySnapshot());
  assert.equal(nominal.sloPass, true);
  assert.equal(nominal.overallSeverity, 'OK');
  assert.equal(nominal.shouldPageOnCall, false);
  assert.equal(nominal.zeroFeeInvariantIntact, true);
  assert.deepEqual(nominal.alerts, []);
  assert.equal(nominal.computed.errorRatePercent, 0.1);
  assert.equal(nominal.computed.pgPoolUtilizationPercent, 40);
  assert.equal(nominal.computed.workerFeePaise, '0');

  // Exact passing boundaries: p95=250ms, p99=800ms, errorRate=0.5%, pool=84.99%, dlq=0
  const boundary = evaluateSloAndAlerts({
    apiP95Ms: DEFAULT_SLO_THRESHOLDS.p95WarnMs,
    apiP99Ms: DEFAULT_SLO_THRESHOLDS.p99WarnMs,
    errorRatePercent: DEFAULT_SLO_THRESHOLDS.errorRateWarnPercent,
    pgPoolUtilizationPercent: 84.99,
    webhookDeadLetterCount: 0,
    workerFeePaise: '0',
  });
  assert.equal(boundary.sloPass, true);
  assert.equal(boundary.overallSeverity, 'OK');
});

test('[V4-SLO-02] Any ₹0 worker fee violation (> 0n or WALLET channel) triggers unconditional instant P0_PAGE', () => {
  const feeBigInt = evaluateSloAndAlerts(healthySnapshot({ workerFeePaise: 1n }));
  assert.equal(feeBigInt.sloPass, false);
  assert.equal(feeBigInt.overallSeverity, 'P0_PAGE');
  assert.equal(feeBigInt.shouldPageOnCall, true);
  assert.equal(feeBigInt.zeroFeeInvariantIntact, false);
  assert.equal(feeBigInt.alerts[0].code, 'WORKER_ZERO_FEE_VIOLATION');

  // Huge BigInt > Number.MAX_SAFE_INTEGER preserves exact decimal string without precision loss
  const hugeFee = evaluateSloAndAlerts(healthySnapshot({ workerFeePaise: '90071992547409931' }));
  assert.equal(hugeFee.overallSeverity, 'P0_PAGE');
  assert.equal(hugeFee.computed.workerFeePaise, '90071992547409931');

  // WALLET payout channel also pages immediately even when workerFeePaise === 0n
  const walletViolation = evaluateSloAndAlerts(
    healthySnapshot({ workerFeePaise: 0n, payoutChannel: 'WALLET' })
  );
  assert.equal(walletViolation.overallSeverity, 'P0_PAGE');
  assert.equal(walletViolation.zeroFeeInvariantIntact, false);
  assert.equal(walletViolation.alerts[0].code, 'WORKER_WALLET_CHANNEL_VIOLATION');

  // Custom relaxed thresholds cannot suppress WORKER_ZERO_FEE_VIOLATION
  const relaxed = evaluateSloAndAlerts(healthySnapshot({ workerFeeViolations: 1 }), {
    p95WarnMs: 5000,
    p95CritMs: 9000,
    errorRateWarnPercent: 50,
    errorRateCritPercent: 90,
  });
  assert.equal(relaxed.overallSeverity, 'P0_PAGE');
  assert.equal(relaxed.shouldPageOnCall, true);
});

test('[V4-SLO-03] Rejects unsafe Number() or malformed workerFeePaise inputs fail-closed', () => {
  for (const badFee of [0, 100, -1n, '12.50', '-5', '100n', 'abc'] as unknown[]) {
    assert.throws(
      () => evaluateSloAndAlerts(healthySnapshot({ workerFeePaise: badFee as never })),
      SloEvaluationError
    );
  }
});

test('[V4-SLO-04] Enforces API latency budgets p95 (<= 250ms) and p99 (<= 800ms) with warn and critical severities', () => {
  const warnLatency = evaluateSloAndAlerts(healthySnapshot({ apiP95Ms: 251, apiP99Ms: 801 }));
  assert.equal(warnLatency.sloPass, false);
  assert.equal(warnLatency.overallSeverity, 'P1_HIGH');
  assert.equal(warnLatency.shouldPageOnCall, false);
  assert.deepEqual(
    warnLatency.alerts.map((a) => a.code).sort(),
    ['API_P95_LATENCY_BREACH', 'API_P99_LATENCY_BREACH']
  );

  const critLatency = evaluateSloAndAlerts(healthySnapshot({ apiP95Ms: 550, apiP99Ms: 1600 }));
  assert.equal(critLatency.overallSeverity, 'P0_PAGE');
  assert.equal(critLatency.shouldPageOnCall, true);
  assert.deepEqual(
    critLatency.alerts.map((a) => a.code).sort(),
    ['API_P95_LATENCY_CRITICAL', 'API_P99_LATENCY_CRITICAL']
  );
});

test('[V4-SLO-05] Enforces API 5xx error rate budget (<= 0.5%) via percentage or request counts', () => {
  // 6 / 1000 = 0.6% -> P1_HIGH
  const warnErr = evaluateSloAndAlerts(healthySnapshot({ errors5xx: 6, totalRequests: 1000 }));
  assert.equal(warnErr.overallSeverity, 'P1_HIGH');
  assert.equal(warnErr.computed.errorRatePercent, 0.6);
  assert.equal(warnErr.alerts[0].code, 'API_ERROR_RATE_BREACH');

  // 25 / 1000 = 2.5% -> P0_PAGE
  const critErr = evaluateSloAndAlerts(healthySnapshot({ errors5xx: 25, totalRequests: 1000 }));
  assert.equal(critErr.overallSeverity, 'P0_PAGE');
  assert.equal(critErr.shouldPageOnCall, true);
  assert.equal(critErr.alerts[0].code, 'API_ERROR_RATE_CRITICAL');

  // Zero traffic window is handled safely without divide-by-zero NaN
  const zeroTraffic = evaluateSloAndAlerts(healthySnapshot({ errors5xx: 0, totalRequests: 0 }));
  assert.equal(zeroTraffic.sloPass, true);
  assert.equal(zeroTraffic.computed.errorRatePercent, 0);
});

test('[V4-SLO-06] Enforces PG16 pool exhaustion thresholds (>= 85% warn, >= 95% critical) and waiter queues', () => {
  // 17 / 20 = 85% -> P1_HIGH warn
  const warnPool = evaluateSloAndAlerts(
    healthySnapshot({ pgPoolActiveConnections: 17, pgPoolMaxConnections: 20 })
  );
  assert.equal(warnPool.computed.pgPoolUtilizationPercent, 85);
  assert.equal(warnPool.overallSeverity, 'P1_HIGH');
  assert.equal(warnPool.alerts[0].code, 'PG_POOL_SATURATION_WARN');

  // 19 / 20 = 95% -> P0_PAGE critical
  const critPool = evaluateSloAndAlerts(
    healthySnapshot({ pgPoolActiveConnections: 19, pgPoolMaxConnections: 20, pgPoolWaitingCount: 3 })
  );
  assert.equal(critPool.computed.pgPoolUtilizationPercent, 95);
  assert.equal(critPool.overallSeverity, 'P0_PAGE');
  assert.equal(critPool.shouldPageOnCall, true);
  assert.equal(critPool.alerts[0].code, 'PG_POOL_EXHAUSTION_CRIT');
  assert.ok(critPool.alerts.some((a) => a.code === 'PG_POOL_WAITERS_DETECTED'));
});

test('[V4-SLO-07] Enforces webhook dead-letter backlog thresholds and sorts mixed alerts highest-severity-first', () => {
  const warnDlq = evaluateSloAndAlerts(healthySnapshot({ webhookDeadLetterCount: 2 }));
  assert.equal(warnDlq.overallSeverity, 'P2_TICKET');
  assert.equal(warnDlq.shouldPageOnCall, false);
  assert.equal(warnDlq.alerts[0].code, 'WEBHOOK_DLQ_BACKLOG_WARN');

  const mixed = evaluateSloAndAlerts(
    healthySnapshot({
      apiP95Ms: 280, // P1_HIGH
      webhookDeadLetterCount: 12, // P0_PAGE
      pgPoolWaitingCount: 2, // P2_TICKET
    })
  );
  assert.equal(mixed.overallSeverity, 'P0_PAGE');
  assert.equal(mixed.shouldPageOnCall, true);
  assert.equal(mixed.alerts[0].severity, 'P0_PAGE');
  assert.equal(mixed.alerts[1].severity, 'P1_HIGH');
  assert.equal(mixed.alerts[2].severity, 'P2_TICKET');
});

test('[V4-SLO-08] Fails closed on corrupted/NaN/Infinity metrics and inverted p99 < p95 or pool bounds', () => {
  const invalidSnapshots: Array<Partial<SloTelemetrySnapshot>> = [
    { apiP95Ms: Number.NaN },
    { apiP99Ms: Number.POSITIVE_INFINITY },
    { apiP95Ms: 300, apiP99Ms: 200 },
    { errors5xx: 50, totalRequests: 10 },
    { errorRatePercent: 105 },
    { pgPoolActiveConnections: 25, pgPoolMaxConnections: 20 },
    { pgPoolActiveConnections: 0, pgPoolMaxConnections: 0 },
    { webhookDeadLetterCount: -1 },
  ];

  for (const bad of invalidSnapshots) {
    assert.throws(() => evaluateSloAndAlerts(healthySnapshot(bad)), SloEvaluationError);
  }
});

test('[V4-SLO-09] Enforces zero external runtime dependencies and zero Number() calls in v4SloAndAlertThresholds.ts', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'server', 'v4SloAndAlertThresholds.ts'),
    'utf8'
  );
  const codeWithoutComments = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  assert.equal(/^\s*import\s+/m.test(codeWithoutComments), false, 'Must have zero runtime imports');
  assert.equal(/\brequire\s*\(/.test(codeWithoutComments), false, 'Must have zero require() calls');
  const codeOnly = codeWithoutComments
    .replace(/'[^'\n]*'/g, "''")
    .replace(/"[^"\n]*"/g, '""');
  // `Number(...)` must only compute integer percentage ratios, never operate on paise
  const paiseLines = codeOnly
    .split('\n')
    .filter((l) => /paise/i.test(l) && /\bNumber\s*\(/.test(l));
  assert.deepEqual(paiseLines, []);
});
