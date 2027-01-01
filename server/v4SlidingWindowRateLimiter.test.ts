import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  classifyRouteBucket,
  RateLimitError,
  SlidingWindowRateLimiter,
} from './v4SlidingWindowRateLimiter.ts';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

test('[RL-01] Enforces burst limit, accurate X-RateLimit-Remaining countdown, and 429 Retry-After', () => {
  let now = 1_000_000;
  const limiter = new SlidingWindowRateLimiter({
    nowMs: () => now,
    policies: {
      WRITE: { maxRequests: 3, windowMs: 10_000 },
    },
  });

  const req = {
    tenantId: TENANT_A,
    actorId: 'usr-01',
    route: '/api/v1/bookings/create',
    method: 'POST',
  };

  const r1 = limiter.check(req);
  assert.equal(r1.allowed, true);
  assert.equal(r1.statusCode, 200);
  assert.equal(r1.remaining, 2);
  assert.equal(r1.headers['X-RateLimit-Remaining'], '2');

  now += 1_000;
  const r2 = limiter.check(req);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 1);

  now += 1_000;
  const r3 = limiter.check(req);
  assert.equal(r3.allowed, true);
  assert.equal(r3.remaining, 0);
  assert.equal(r3.headers['X-RateLimit-Remaining'], '0');

  // 4th request inside 10s window is denied with 429 + Retry-After
  now += 500; // elapsed since r1 = 2500ms -> 7500ms left -> ceil = 8s
  const r4 = limiter.check(req);
  assert.equal(r4.allowed, false);
  assert.equal(r4.statusCode, 429);
  assert.equal(r4.remaining, 0);
  assert.equal(r4.retryAfterSec, 8);
  assert.equal(r4.headers['Retry-After'], '8');
  assert.equal(r4.headers['X-RateLimit-Remaining'], '0');
});

test('[RL-02] Sliding window recovers incrementally as oldest timestamps slide past windowMs', () => {
  let now = 10_000;
  const limiter = new SlidingWindowRateLimiter({
    nowMs: () => now,
    policies: {
      READ: { maxRequests: 2, windowMs: 5_000 },
    },
  });

  const req = {
    tenantId: TENANT_A,
    actorId: 'worker-7',
    route: '/api/v1/shifts',
    method: 'GET',
  };

  // t=10_000 (allowed 1/2), t=13_000 (allowed 2/2)
  assert.equal(limiter.check(req).allowed, true);
  now = 13_000;
  assert.equal(limiter.check(req).allowed, true);

  // t=14_999 -> both still in [9_999, 14_999] -> denied
  now = 14_999;
  assert.equal(limiter.check(req).statusCode, 429);

  // t=15_001 -> t=10_000 has slid out, while t=13_000 remains -> 1 slot opens!
  now = 15_001;
  const rOpen = limiter.check(req);
  assert.equal(rOpen.allowed, true);
  assert.equal(rOpen.remaining, 0);

  // Immediately another request at t=15_001 is denied because [13_000, 15_001] has 2 requests
  assert.equal(limiter.check(req).statusCode, 429);
});

test('[RL-03] Cross-tenant, cross-actor, and cross-route isolation never bleed quota', () => {
  const now = 50_000;
  const limiter = new SlidingWindowRateLimiter({
    nowMs: () => now,
    policies: {
      AUTH: { maxRequests: 1, windowMs: 60_000 },
    },
  });

  // Exhaust Tenant A + Actor 1 on /api/v1/auth/login
  const a1 = limiter.check({
    tenantId: TENANT_A,
    actorId: 'actor-1',
    route: '/api/v1/auth/login',
    method: 'POST',
  });
  assert.equal(a1.allowed, true);
  assert.equal(
    limiter.check({
      tenantId: TENANT_A,
      actorId: 'actor-1',
      route: '/api/v1/auth/login',
      method: 'POST',
    }).statusCode,
    429
  );

  // Same actorId + route under Tenant B is completely unaffected
  const b1 = limiter.check({
    tenantId: TENANT_B,
    actorId: 'actor-1',
    route: '/api/v1/auth/login',
    method: 'POST',
  });
  assert.equal(b1.allowed, true);

  // Different actor under Tenant A is unaffected
  const a2 = limiter.check({
    tenantId: TENANT_A,
    actorId: 'actor-2',
    route: '/api/v1/auth/login',
    method: 'POST',
  });
  assert.equal(a2.allowed, true);

  // Parameterized UUID paths share a single canonical route bucket
  const export1 = limiter.check({
    tenantId: TENANT_A,
    actorId: 'actor-1',
    route: `/api/v1/tenants/${TENANT_A}/audit-export`,
    method: 'GET',
  });
  assert.equal(export1.bucket, 'EXPORT');
  assert.equal(export1.allowed, true);
});

test('[RL-04] Stricter buckets automatically classify AUTH, MFA, OTP, and EXPORT routes', () => {
  assert.equal(classifyRouteBucket('/api/v1/auth/login', 'POST'), 'AUTH');
  assert.equal(classifyRouteBucket('/api/v1/admin/mfa/verify', 'POST'), 'MFA');
  assert.equal(classifyRouteBucket('/api/v1/worker/send-otp', 'POST'), 'OTP');
  assert.equal(classifyRouteBucket('/api/v1/gm25/audit-export?fmt=csv', 'GET'), 'EXPORT');
  assert.equal(classifyRouteBucket('/api/v1/bookings', 'POST'), 'WRITE');
  assert.equal(classifyRouteBucket('/api/v1/bookings', 'GET'), 'READ');

  const limiter = new SlidingWindowRateLimiter({ nowMs: () => 1_000 });
  assert.equal(limiter.getPolicy('MFA').maxRequests < limiter.getPolicy('READ').maxRequests, true);
  assert.equal(limiter.getPolicy('OTP').maxRequests < limiter.getPolicy('WRITE').maxRequests, true);
  assert.equal(limiter.getPolicy('AUTH').maxRequests < limiter.getPolicy('WRITE').maxRequests, true);
  assert.equal(limiter.getPolicy('EXPORT').maxRequests < limiter.getPolicy('READ').maxRequests, true);
});

test('[RL-05] LRU eviction preserves hot keys and strictly caps cache at maxKeys', () => {
  let now = 10_000;
  const limiter = new SlidingWindowRateLimiter({
    maxKeys: 3,
    nowMs: () => now,
    policies: { READ: { maxRequests: 5, windowMs: 60_000 } },
  });

  // Insert k1, k2, k3
  limiter.check({ tenantId: TENANT_A, actorId: 'k1', route: '/r', method: 'GET' });
  limiter.check({ tenantId: TENANT_A, actorId: 'k2', route: '/r', method: 'GET' });
  limiter.check({ tenantId: TENANT_A, actorId: 'k3', route: '/r', method: 'GET' });
  assert.equal(limiter.size(), 3);

  // Access k1 again -> promotes k1 to MRU; k2 is now LRU
  now += 100;
  limiter.check({ tenantId: TENANT_A, actorId: 'k1', route: '/r', method: 'GET' });

  // Insert k4 -> evicts k2 (LRU), while k1 retains its count (2 hits used, remaining=3)
  now += 100;
  limiter.check({ tenantId: TENANT_A, actorId: 'k4', route: '/r', method: 'GET' });
  assert.equal(limiter.size(), 3);
  assert.equal(limiter.getMetrics().totalEvictedKeys, 1);

  assert.equal(
    limiter.peek({ tenantId: TENANT_A, actorId: 'k1', route: '/r', method: 'GET' }).remaining,
    3
  );
  // k2 was evicted so its bucket starts fresh (remaining === 5)
  assert.equal(
    limiter.peek({ tenantId: TENANT_A, actorId: 'k2', route: '/r', method: 'GET' }).remaining,
    5
  );
});

test('[RL-06] Bounded memory guarantee: zero unbounded growth across 10,000+ unique keys', () => {
  let now = 100_000;
  const MAX_CAP = 256;
  const limiter = new SlidingWindowRateLimiter({
    maxKeys: MAX_CAP,
    nowMs: () => now,
  });

  const TOTAL_KEYS = 10_500;
  for (let i = 0; i < TOTAL_KEYS; i += 1) {
    now += 1;
    limiter.check({
      tenantId: `tenant-${i % 17}`,
      actorId: `attacker-ip-${i}`,
      route: '/api/v1/auth/login',
      method: 'POST',
    });
  }

  const metrics = limiter.getMetrics();
  assert.equal(limiter.size(), MAX_CAP);
  assert.equal(metrics.activeKeys, MAX_CAP);
  assert.equal(metrics.totalChecks, TOTAL_KEYS);
  assert.equal(metrics.totalEvictedKeys, TOTAL_KEYS - MAX_CAP);
});

test('[RL-07] Fail-closed input validation & static hygiene gate', () => {
  assert.throws(
    () => new SlidingWindowRateLimiter({ maxKeys: 0 }),
    (err: unknown) => err instanceof RateLimitError && err.code === 'INVALID_RATE_LIMIT_CONFIG'
  );

  const limiter = new SlidingWindowRateLimiter({ nowMs: () => 1_000 });
  assert.throws(
    () =>
      limiter.check({
        tenantId: '   ',
        actorId: 'u1',
        route: '/api/v1/x',
      }),
    (err: unknown) => err instanceof RateLimitError && err.code === 'INVALID_RATE_LIMIT_INPUT'
  );

  const src = fs.readFileSync(
    path.join(process.cwd(), 'server', 'v4SlidingWindowRateLimiter.ts'),
    'utf8'
  );
  assert.equal(/^import\s+/m.test(src), false);
  assert.equal(src.includes('Math.random'), false);
  assert.equal(/dark:|bg-white|className/.test(src), false);
});
