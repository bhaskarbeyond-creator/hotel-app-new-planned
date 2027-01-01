import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  evaluateSessionPolicy,
  maskNetworkPrefix,
  planConcurrentSessionEvictions,
} from './v4SessionPolicyEvaluator';

const MODULE_PATH = path.resolve(import.meta.dirname, 'v4SessionPolicyEvaluator.ts');

test('[V4-SES-01] Allows valid active sessions across 4 permitted roles and enforces zero key-in-obj usage', () => {
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  const codeOnly = src
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '""');
  assert.equal(/\bin\s+[A-Za-z_$]/.test(codeOnly), false);

  const adminDecision = evaluateSessionPolicy(
    {
      sessionId: 'sess-adm-01',
      userId: 'usr-adm-01',
      tenantId: 'tenant-hyd-01',
      role: 'ADMIN',
      epoch: 3,
      createdAtUtc: '2027-01-01T08:00:00Z',
      lastActivityAtUtc: '2027-01-01T09:50:00Z',
      mfaStepUpVerifiedAtUtc: '2027-01-01T09:55:00Z',
      sourceIp: '198.51.100.44',
    },
    {
      userRevokedEpoch: 3,
      nowUtc: '2027-01-01T10:00:00Z',
      requireMfaStepUp: true,
    }
  );
  assert.equal(adminDecision.allowed, true);
  assert.equal(adminDecision.mfaStepUpValid, true);
  assert.equal(adminDecision.findings.length, 0);

  const workerDecision = evaluateSessionPolicy(
    {
      sessionId: 'sess-wrk-01',
      userId: 'usr-wrk-01',
      tenantId: 'tenant-hyd-01',
      role: 'WORKER',
      epoch: 1,
      createdAtUtc: '2026-12-28T10:00:00Z',
      lastActivityAtUtc: '2027-01-01T02:00:00Z',
      sourceIp: '203.0.113.19',
    },
    {
      userRevokedEpoch: 1,
      nowUtc: '2027-01-01T10:00:00Z',
    }
  );
  assert.equal(workerDecision.allowed, true);
  assert.equal(workerDecision.mfaStepUpValid, false);
});

test('[V4-SES-02] Enforces role-specific idle timeouts (30m ADMIN/BUYER vs 24h AGENCY/WORKER)', () => {
  const buyerExpiredIdle = evaluateSessionPolicy(
    {
      sessionId: 'sess-buy-idle',
      userId: 'usr-buy-01',
      tenantId: 'tenant-hyd-01',
      role: 'BUYER',
      epoch: 1,
      createdAtUtc: '2027-01-01T08:00:00Z',
      lastActivityAtUtc: '2027-01-01T09:29:59Z',
    },
    {
      userRevokedEpoch: 1,
      nowUtc: '2027-01-01T10:00:00Z',
    }
  );
  assert.equal(buyerExpiredIdle.allowed, false);
  assert.ok(buyerExpiredIdle.findings.some((f) => f.code === 'IDLE_TIMEOUT_EXCEEDED'));

  const agencyWithin24h = evaluateSessionPolicy(
    {
      sessionId: 'sess-ag-ok',
      userId: 'usr-ag-01',
      tenantId: 'tenant-hyd-01',
      role: 'AGENCY',
      epoch: 1,
      createdAtUtc: '2026-12-31T08:00:00Z',
      lastActivityAtUtc: '2026-12-31T10:00:01Z',
    },
    {
      userRevokedEpoch: 1,
      nowUtc: '2027-01-01T10:00:00Z',
    }
  );
  assert.equal(agencyWithin24h.allowed, true);
});

test('[V4-SES-03] Enforces per-role absolute max lifetimes (12h ADMIN, 24h BUYER, 7d AGENCY/WORKER)', () => {
  const adminOver12h = evaluateSessionPolicy(
    {
      sessionId: 'sess-adm-old',
      userId: 'usr-adm-02',
      tenantId: 'tenant-blr-01',
      role: 'ADMIN',
      epoch: 2,
      createdAtUtc: '2027-01-01T00:00:00Z',
      lastActivityAtUtc: '2027-01-01T11:50:00Z',
    },
    {
      userRevokedEpoch: 2,
      nowUtc: '2027-01-01T12:00:01Z',
    }
  );
  assert.equal(adminOver12h.allowed, false);
  assert.ok(adminOver12h.findings.some((f) => f.code === 'ABSOLUTE_LIFETIME_EXCEEDED'));

  const buyerOver24h = evaluateSessionPolicy(
    {
      sessionId: 'sess-buy-old',
      userId: 'usr-buy-02',
      tenantId: 'tenant-blr-01',
      role: 'BUYER',
      epoch: 1,
      createdAtUtc: '2027-01-01T00:00:00Z',
      lastActivityAtUtc: '2027-01-02T00:00:00Z',
    },
    {
      userRevokedEpoch: 1,
      nowUtc: '2027-01-02T00:00:01Z',
    }
  );
  assert.equal(buyerOver24h.allowed, false);
  assert.ok(buyerOver24h.findings.some((f) => f.code === 'ABSOLUTE_LIFETIME_EXCEEDED'));
});

test('[V4-SES-04] Enforces strict 10m MFA step-up freshness on ADMIN and BUYER actions', () => {
  const staleMfa = evaluateSessionPolicy(
    {
      sessionId: 'sess-adm-stale-mfa',
      userId: 'usr-adm-03',
      tenantId: 'tenant-mum-01',
      role: 'ADMIN',
      epoch: 1,
      createdAtUtc: '2027-01-01T09:00:00Z',
      lastActivityAtUtc: '2027-01-01T10:05:00Z',
      mfaStepUpVerifiedAtUtc: '2027-01-01T09:59:59Z',
    },
    {
      userRevokedEpoch: 1,
      nowUtc: '2027-01-01T10:10:00Z',
      requireMfaStepUp: true,
    }
  );
  assert.equal(staleMfa.allowed, false);
  assert.equal(staleMfa.mfaStepUpValid, false);
  assert.ok(staleMfa.findings.some((f) => f.code === 'MFA_STEP_UP_STALE'));

  const missingMfa = evaluateSessionPolicy(
    {
      sessionId: 'sess-buy-no-mfa',
      userId: 'usr-buy-03',
      tenantId: 'tenant-mum-01',
      role: 'BUYER',
      epoch: 1,
      createdAtUtc: '2027-01-01T10:00:00Z',
      lastActivityAtUtc: '2027-01-01T10:05:00Z',
    },
    {
      userRevokedEpoch: 1,
      nowUtc: '2027-01-01T10:10:00Z',
      requireMfaStepUp: true,
    }
  );
  assert.equal(missingMfa.allowed, false);
  assert.ok(missingMfa.findings.some((f) => f.code === 'MFA_STEP_UP_REQUIRED'));
});

test('[V4-SES-05] Strictly forbids AGENCY and WORKER from holding MFA step-up grants', () => {
  for (const role of ['AGENCY', 'WORKER']) {
    const decision = evaluateSessionPolicy(
      {
        sessionId: `sess-${role.toLowerCase()}-mfa`,
        userId: `usr-${role.toLowerCase()}-01`,
        tenantId: 'tenant-del-01',
        role,
        epoch: 1,
        createdAtUtc: '2027-01-01T09:00:00Z',
        lastActivityAtUtc: '2027-01-01T09:58:00Z',
        mfaStepUpVerifiedAtUtc: '2027-01-01T09:58:00Z',
        mfaStepUpGranted: true,
      },
      {
        userRevokedEpoch: 1,
        nowUtc: '2027-01-01T10:00:00Z',
      }
    );
    assert.equal(decision.allowed, false);
    assert.ok(decision.findings.some((f) => f.code === 'MFA_STEP_UP_FORBIDDEN_FOR_ROLE'));
  }
});

test('[V4-SES-06] Kills session immediately when session.epoch < userRevokedEpoch', () => {
  const killed = evaluateSessionPolicy(
    {
      sessionId: 'sess-killed-epoch',
      userId: 'usr-adm-04',
      tenantId: 'tenant-che-01',
      role: 'ADMIN',
      epoch: 4,
      createdAtUtc: '2027-01-01T09:50:00Z',
      lastActivityAtUtc: '2027-01-01T09:59:00Z',
    },
    {
      userRevokedEpoch: 5,
      nowUtc: '2027-01-01T10:00:00Z',
    }
  );
  assert.equal(killed.allowed, false);
  assert.ok(killed.findings.some((f) => f.code === 'REVOCATION_EPOCH_KILLED'));
});

test('[V4-SES-07] Concurrent session cap deterministically returns exact oldest session IDs to revoke', () => {
  const sessions = [
    {
      sessionId: 'sess-3',
      createdAtUtc: '2027-01-01T09:00:00Z',
      lastActivityAtUtc: '2027-01-01T09:30:00Z',
    },
    {
      sessionId: 'sess-1',
      createdAtUtc: '2027-01-01T07:00:00Z',
      lastActivityAtUtc: '2027-01-01T09:55:00Z',
    },
    {
      sessionId: 'sess-4',
      createdAtUtc: '2027-01-01T09:30:00Z',
      lastActivityAtUtc: '2027-01-01T09:59:00Z',
    },
    {
      sessionId: 'sess-2',
      createdAtUtc: '2027-01-01T08:00:00Z',
      lastActivityAtUtc: '2027-01-01T09:50:00Z',
    },
  ];

  const plan = planConcurrentSessionEvictions(sessions, 2);
  assert.deepEqual(plan.revokeSessionIds, ['sess-1', 'sess-2']);
  assert.deepEqual(plan.keepSessionIds, ['sess-3', 'sess-4']);

  const decisionForEvicted = evaluateSessionPolicy(
    {
      sessionId: 'sess-1',
      userId: 'usr-adm-05',
      tenantId: 'tenant-hyd-01',
      role: 'ADMIN',
      epoch: 1,
      createdAtUtc: '2027-01-01T07:00:00Z',
      lastActivityAtUtc: '2027-01-01T09:55:00Z',
    },
    {
      userRevokedEpoch: 1,
      nowUtc: '2027-01-01T10:00:00Z',
      maxConcurrentSessions: 2,
      activeSessionsForUser: sessions,
    }
  );
  assert.equal(decisionForEvicted.allowed, false);
  assert.deepEqual(decisionForEvicted.evictionPlan?.revokeSessionIds, ['sess-1', 'sess-2']);
  assert.ok(decisionForEvicted.findings.some((f) => f.code === 'CONCURRENT_SESSION_LIMIT_EXCEEDED'));
});

test('[V4-SES-08] Rejects forbidden SYSTEM/OPERATOR roles and calendar-rollover UTC timestamps', () => {
  for (const forbidden of ['SYSTEM', 'OPERATOR']) {
    const decision = evaluateSessionPolicy(
      {
        sessionId: 'sess-forbid',
        userId: 'usr-forbid',
        tenantId: 'tenant-hyd-01',
        role: forbidden,
        epoch: 1,
        createdAtUtc: '2027-01-01T09:00:00Z',
        lastActivityAtUtc: '2027-01-01T09:55:00Z',
      },
      {
        userRevokedEpoch: 1,
        nowUtc: '2027-01-01T10:00:00Z',
      }
    );
    assert.equal(decision.allowed, false);
    assert.equal(decision.role, 'INVALID');
    assert.ok(decision.findings.some((f) => f.code === 'FORBIDDEN_ROLE'));
  }

  const rollover = evaluateSessionPolicy(
    {
      sessionId: 'sess-rollover',
      userId: 'usr-buy-09',
      tenantId: 'tenant-hyd-01',
      role: 'BUYER',
      epoch: 1,
      createdAtUtc: '2027-02-30T09:00:00Z',
      lastActivityAtUtc: '2027-02-30T09:55:00Z',
    },
    {
      userRevokedEpoch: 1,
      nowUtc: '2027-01-01T10:00:00Z',
    }
  );
  assert.equal(rollover.allowed, false);
  assert.ok(rollover.findings.some((f) => f.code === 'INVALID_TIMESTAMP'));
});

test('[V4-SES-09] Never leaks raw IPv4 or IPv6 addresses in findings, network prefix, or serialized output', () => {
  const rawIpv4 = '203.0.113.217';
  const rawIpv6 = '2001:0db8:85a3:0042:1000:8a2e:0370:7334';

  assert.equal(maskNetworkPrefix(rawIpv4), '203.0.0.0/16');
  assert.equal(maskNetworkPrefix(rawIpv6), '2001:0db8:85a3::/48');

  const denied = evaluateSessionPolicy(
    {
      sessionId: 'sess-ip-mask',
      userId: 'usr-buy-10',
      tenantId: 'tenant-hyd-01',
      role: 'BUYER',
      epoch: 0,
      createdAtUtc: '2027-01-01T00:00:00Z',
      lastActivityAtUtc: '2027-01-01T00:10:00Z',
      sourceIp: rawIpv4,
    },
    {
      userRevokedEpoch: 2,
      nowUtc: '2027-01-01T10:00:00Z',
    }
  );

  const serialized = JSON.stringify(denied);
  assert.equal(serialized.includes(rawIpv4), false);
  assert.equal(denied.maskedNetworkPrefix, '203.0.0.0/16');
  assert.ok(denied.findings.every((f) => f.maskedNetworkPrefix === '203.0.0.0/16'));
});

test('[V4-SES-10] Emits deterministic SHA-256 policy receipt hash across repeated evaluations', () => {
  const session = {
    sessionId: 'sess-det-01',
    userId: 'usr-adm-det',
    tenantId: 'tenant-hyd-01',
    role: 'ADMIN',
    epoch: 2,
    createdAtUtc: '2027-01-01T09:00:00Z',
    lastActivityAtUtc: '2027-01-01T09:50:00Z',
    mfaStepUpVerifiedAtUtc: '2027-01-01T09:55:00Z',
    sourceIp: '198.51.100.88',
  };
  const ctx = {
    userRevokedEpoch: 2,
    nowUtc: '2027-01-01T10:00:00Z',
    requireMfaStepUp: true,
  };

  const r1 = evaluateSessionPolicy(session, ctx);
  const r2 = evaluateSessionPolicy(session, ctx);
  const r3 = evaluateSessionPolicy(session, { ...ctx, nowUtc: '2027-01-01T10:00:01Z' });

  assert.match(r1.policyReceiptSha256, /^[0-9a-f]{64}$/);
  assert.equal(r1.policyReceiptSha256, r2.policyReceiptSha256);
  assert.notEqual(r1.policyReceiptSha256, r3.policyReceiptSha256);
});

// ── R-tests: AI Studio audit (dd17e4a) ──
test('R1 IPv4 with port never leaks the raw address into the masked prefix (P1)', () => {
  const masked = maskNetworkPrefix('10.20.30.40:8080');
  assert.ok(!masked.includes('10.20.30.40'), masked);
  assert.ok(!masked.includes('8080'), masked);
  const ctx = { userRevokedEpoch: 1, nowUtc: '2027-01-01T10:00:00Z', requireMfaStepUp: false };
  const decision = evaluateSessionPolicy(
    {
      sessionId: 'sess-r1-0001',
      userId: 'u-1',
      tenantId: 't-1',
      role: 'ADMIN',
      epoch: 1,
      createdAtUtc: '2027-01-01T09:00:00Z',
      lastActivityAtUtc: '2027-01-01T09:50:00Z',
      sourceIp: '10.20.30.40:8080',
    },
    ctx,
  );
  assert.ok(!JSON.stringify(decision).includes('10.20.30.40'));
});

test('R2 bare IPv4 and garbage colon strings are masked, IPv6 still prefix-masked', () => {
  assert.equal(maskNetworkPrefix('1.2.3.4'), '1.2.0.0/16');
  assert.equal(maskNetworkPrefix('2001:db8:85a3::8a2e:370:7334'), '2001:db8:85a3::/48');
  assert.equal(maskNetworkPrefix('not:an:ip:at:all'), '[MASKED_NET]');
});
