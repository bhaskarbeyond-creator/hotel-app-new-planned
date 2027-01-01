import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_RATE_LIMIT_TIERS,
  HOSPITALITY_RATE_LIMIT_POLICY_MATRIX,
  SAFETY_SOS_EMERGENCY_FLOOR_BURST,
  SAFETY_SOS_EMERGENCY_FLOOR_REQUESTS,
  VALID_KEY_SCOPES,
  buildRateLimitDeniedResponse,
  buildRateLimitHeaders,
  buildScopedRateLimitKey,
  classifyHospitalityRouteTier,
  evaluateRateLimitDecision,
  getTierPolicy,
  resolveEffectiveTierPolicy,
} from './v4RateLimitAndAbusePolicy';

test('1. Matrix covers all 7 required hospitality tiers with valid invariants and strictest AUTH_OTP_MFA', () => {
  assert.deepEqual(ALL_RATE_LIMIT_TIERS, [
    'AUTH_OTP_MFA',
    'WEBHOOK_INGRESS',
    'EXPENSIVE_EXPORT',
    'MUTATION_STANDARD',
    'READ_STANDARD',
    'PUBLIC_CATALOG',
    'SAFETY_SOS',
  ]);

  for (const tier of ALL_RATE_LIMIT_TIERS) {
    const p = HOSPITALITY_RATE_LIMIT_POLICY_MATRIX[tier];
    assert.equal(p.tier, tier);
    assert.ok(Number.isSafeInteger(p.windowSec) && p.windowSec > 0);
    assert.ok(Number.isSafeInteger(p.maxRequests) && p.maxRequests > 0);
    assert.ok(Number.isSafeInteger(p.burst) && p.burst >= 0);
    assert.ok(VALID_KEY_SCOPES.has(p.keyScope));
  }

  const auth = getTierPolicy('AUTH_OTP_MFA');
  assert.equal(auth.keyScope, 'IP');
  assert.equal(auth.failClosed, true);
  assert.ok(auth.maxRequests < getTierPolicy('EXPENSIVE_EXPORT').maxRequests);
  assert.ok(auth.maxRequests < getTierPolicy('MUTATION_STANDARD').maxRequests);
  assert.ok(auth.maxRequests < getTierPolicy('READ_STANDARD').maxRequests);
  assert.ok(auth.maxRequests < getTierPolicy('PUBLIC_CATALOG').maxRequests);
  assert.ok(auth.maxRequests < getTierPolicy('WEBHOOK_INGRESS').maxRequests);
  assert.ok(auth.maxRequests < getTierPolicy('SAFETY_SOS').maxRequests);
});

test('2. SAFETY_SOS never rate-blocks at or below emergency floor even with restrictive overrides', () => {
  const sos = getTierPolicy('SAFETY_SOS');
  assert.equal(sos.keyScope, 'DEVICE');
  assert.equal(sos.failClosed, false);
  assert.ok(sos.maxRequests >= SAFETY_SOS_EMERGENCY_FLOOR_REQUESTS);

  // Attempting to clamp SAFETY_SOS below emergency floor automatically snaps back up.
  const clamped = resolveEffectiveTierPolicy('SAFETY_SOS', {
    maxRequests: 1,
    burst: 0,
  });
  assert.equal(clamped.maxRequests, SAFETY_SOS_EMERGENCY_FLOOR_REQUESTS);
  assert.equal(clamped.burst, SAFETY_SOS_EMERGENCY_FLOOR_BURST);

  const nowMs = 1_760_000_010_000;
  for (let count = 0; count < SAFETY_SOS_EMERGENCY_FLOOR_REQUESTS; count += 1) {
    const decision = evaluateRateLimitDecision({
      tier: 'SAFETY_SOS',
      currentCount: count,
      nowMs,
      windowStartMs: nowMs - 10_000,
      override: { maxRequests: 2, burst: 0 },
    });
    assert.equal(decision.allowed, true);
    assert.equal(decision.status, 200);
    assert.equal(decision.emergencyFloorApplied, true);
  }

  // Only strictly above the full SOS + burst ceiling does an abusive flood get throttled.
  const flooded = evaluateRateLimitDecision({
    tier: 'SAFETY_SOS',
    currentCount: sos.maxRequests + sos.burst,
    nowMs,
    windowStartMs: nowMs - 10_000,
  });
  assert.equal(flooded.allowed, false);
  assert.equal(flooded.status, 429);
});

test('3. Route classifier maps hospitality paths accurately and fails closed on unknown methods', () => {
  assert.equal(classifyHospitalityRouteTier('POST', '/api/v1/auth/login'), 'AUTH_OTP_MFA');
  assert.equal(classifyHospitalityRouteTier('POST', '/api/v1/admin/mfa/verify'), 'AUTH_OTP_MFA');
  assert.equal(classifyHospitalityRouteTier('POST', '/api/v1/webhooks/razorpay'), 'WEBHOOK_INGRESS');
  assert.equal(classifyHospitalityRouteTier('GET', '/api/v1/finance-reports/trial-balance'), 'EXPENSIVE_EXPORT');
  assert.equal(classifyHospitalityRouteTier('POST', '/api/v1/safety/dpdp/requests'), 'EXPENSIVE_EXPORT');
  assert.equal(classifyHospitalityRouteTier('POST', '/api/v1/bookings'), 'MUTATION_STANDARD');
  assert.equal(classifyHospitalityRouteTier('GET', '/api/v1/approvals/queue'), 'READ_STANDARD');
  assert.equal(classifyHospitalityRouteTier('GET', '/healthz'), 'PUBLIC_CATALOG');
  assert.equal(classifyHospitalityRouteTier('GET', '/api/v1/marketplace/public/venues'), 'PUBLIC_CATALOG');
  assert.equal(classifyHospitalityRouteTier('POST', '/api/v1/safety/sos'), 'SAFETY_SOS');
  assert.equal(classifyHospitalityRouteTier('POST', '/api/v1/safety/sos/sos-1/ack'), 'SAFETY_SOS');
  assert.equal(classifyHospitalityRouteTier('POST', '/api/v1/safety/incidents'), 'SAFETY_SOS');
  // Unrecognized HTTP method fails closed to MUTATION_STANDARD.
  assert.equal(classifyHospitalityRouteTier('TRACE', '/api/v1/approvals/queue'), 'MUTATION_STANDARD');
});

test('4. Fail-closed 429 emits Retry-After, X-RateLimit-*, and Cache-Control: no-store headers', () => {
  const nowMs = 1_760_000_025_200;
  const windowStartMs = 1_760_000_000_000; // 60s window => 34.8s left => 35s
  const policy = getTierPolicy('AUTH_OTP_MFA');

  const blocked = evaluateRateLimitDecision({
    tier: 'AUTH_OTP_MFA',
    currentCount: policy.maxRequests + policy.burst,
    nowMs,
    windowStartMs,
  });

  assert.equal(blocked.allowed, false);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.retryAfterSec, 35);

  const headers = buildRateLimitHeaders(blocked);
  assert.equal(headers['X-RateLimit-Limit'], String(policy.maxRequests));
  assert.equal(headers['X-RateLimit-Remaining'], '0');
  assert.equal(headers['X-RateLimit-Reset'], '1760000060');
  assert.equal(headers['X-RateLimit-Policy'], '5;w=60;burst=2;scope=IP');
  assert.equal(headers['Retry-After'], '35');
  assert.equal(headers['Cache-Control'], 'no-store');
});

test('5. Allowed requests report remaining capacity and omit Retry-After header', () => {
  const nowMs = 1_760_000_010_000;
  const decision = evaluateRateLimitDecision({
    tier: 'MUTATION_STANDARD',
    currentCount: 4,
    nowMs,
    windowStartMs: 1_760_000_000_000,
  });

  assert.equal(decision.allowed, true);
  assert.equal(decision.status, 200);
  // maxRequests (45) + burst (10) = 55; after 5th request => 50 remaining
  assert.equal(decision.effectiveCeiling, 55);
  assert.equal(decision.remaining, 50);

  const headers = buildRateLimitHeaders(decision);
  assert.equal(headers['X-RateLimit-Limit'], '45');
  assert.equal(headers['X-RateLimit-Remaining'], '50');
  assert.equal(headers['Retry-After'], undefined);
  assert.equal(headers['Cache-Control'], undefined);
});

test('6. Key scoping isolates IP, USER, TENANT, DEVICE without cross-tenant or blank-key collisions', () => {
  const exportA = buildScopedRateLimitKey({
    tier: 'EXPENSIVE_EXPORT',
    tenantId: 'tenant-vizag-1',
    userId: 'u-1',
    ip: '203.0.113.10',
    routeGroup: 'gst-export',
  });
  const exportB = buildScopedRateLimitKey({
    tier: 'EXPENSIVE_EXPORT',
    tenantId: 'tenant-vizag-2',
    userId: 'u-1',
    ip: '203.0.113.10',
    routeGroup: 'gst-export',
  });
  assert.notEqual(exportA, exportB);
  assert.ok(exportA.includes(':TENANT:'));

  // Missing tenant falls back to IP isolation rather than a shared empty key.
  const exportAnon1 = buildScopedRateLimitKey({
    tier: 'EXPENSIVE_EXPORT',
    ip: '198.51.100.1',
  });
  const exportAnon2 = buildScopedRateLimitKey({
    tier: 'EXPENSIVE_EXPORT',
    ip: '198.51.100.2',
  });
  assert.notEqual(exportAnon1, exportAnon2);

  const sosKey = buildScopedRateLimitKey({
    tier: 'SAFETY_SOS',
    tenantId: 't-1',
    deviceId: 'dev-guard-99',
    ip: '198.51.100.1',
  });
  assert.ok(sosKey.includes(':DEVICE:'));
  assert.ok(sosKey.includes('device:dev-guard-99'));
});

test('7. Override validator rejects invalid windows, negative bursts, zero limits, and bad scopes', () => {
  assert.throws(() => resolveEffectiveTierPolicy('READ_STANDARD', { windowSec: 0 }), RangeError);
  assert.throws(() => resolveEffectiveTierPolicy('READ_STANDARD', { maxRequests: 0 }), RangeError);
  assert.throws(() => resolveEffectiveTierPolicy('READ_STANDARD', { burst: -1 }), RangeError);
  assert.throws(
    () =>
      resolveEffectiveTierPolicy('READ_STANDARD', {
        keyScope: 'GLOBAL' as never,
      }),
    RangeError
  );
});

test('8. Window rollover boundary never emits Retry-After < 1s when blocked', () => {
  const windowStartMs = 1_760_000_000_000;
  const exactRolloverMs = 1_760_000_060_000;
  const decision = evaluateRateLimitDecision({
    tier: 'WEBHOOK_INGRESS',
    currentCount: 200,
    nowMs: exactRolloverMs,
    windowStartMs,
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.retryAfterSec, 60);
  assert.equal(decision.resetEpochSec, 1_760_000_120);
});

test('9. Denied 429 JSON envelope contains clean metadata with zero PII leakage', () => {
  const blocked = evaluateRateLimitDecision({
    tier: 'EXPENSIVE_EXPORT',
    currentCount: 15,
    nowMs: 1_760_000_050_000,
    windowStartMs: 1_760_000_000_000,
  });
  const res = buildRateLimitDeniedResponse(blocked);
  assert.equal(res.status, 429);
  assert.equal(res.body.error, 'RATE_LIMIT_EXCEEDED');
  assert.equal(res.body.tier, 'EXPENSIVE_EXPORT');
  assert.equal(res.body.keyScope, 'TENANT');
  assert.equal(res.body.retryAfterSec, 250);

  // Calling buildRateLimitDeniedResponse on an allowed decision throws fail-closed.
  const allowed = evaluateRateLimitDecision({
    tier: 'READ_STANDARD',
    currentCount: 0,
    nowMs: 1_760_000_000_000,
    windowStartMs: 1_760_000_000_000,
  });
  assert.throws(() => buildRateLimitDeniedResponse(allowed));
});

test('10. Burst tolerance adds cleanly above steady-state maxRequests without unbounded growth', () => {
  const mut = getTierPolicy('MUTATION_STANDARD');
  const atSteadyMax = evaluateRateLimitDecision({
    tier: 'MUTATION_STANDARD',
    currentCount: mut.maxRequests, // inside burst headroom
    nowMs: 1_760_000_001_000,
    windowStartMs: 1_760_000_000_000,
  });
  assert.equal(atSteadyMax.allowed, true);

  const overBurst = evaluateRateLimitDecision({
    tier: 'MUTATION_STANDARD',
    currentCount: mut.maxRequests + mut.burst,
    nowMs: 1_760_000_001_000,
    windowStartMs: 1_760_000_000_000,
  });
  assert.equal(overBurst.allowed, false);
  assert.equal(overBurst.status, 429);
});
