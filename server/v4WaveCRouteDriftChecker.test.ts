import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WaveCRouteDriftCheckerError,
  checkWaveCRouteDrift,
  type RouteDriftCheckInput,
} from './v4WaveCRouteDriftChecker';

function cleanFixture(): RouteDriftCheckInput {
  return {
    manifestRoutes: [
      {
        destinationId: 'admin.approvals.queue',
        role: 'ADMIN',
        status: 'WIRED',
        method: 'GET',
        path: '/api/v1/approvals/queue',
      },
      {
        destinationId: 'worker.safety.sos',
        role: 'WORKER',
        status: 'WIRED',
        method: 'POST',
        path: '/api/v1/workers/:workerId/sos',
      },
      {
        destinationId: 'buyer.credit.future',
        role: 'BUYER',
        status: 'INTEGRATION_PENDING',
        method: 'GET',
        path: '/api/v1/buyer/credit-line',
      },
    ],
    serverRoutes: [
      { method: 'GET', path: '/api/v1/approvals/queue', roles: ['ADMIN'] },
      {
        method: 'POST',
        path: '/api/v1/workers/:workerId/sos',
        roles: ['WORKER', 'ADMIN'],
      },
    ],
    openApiRoutes: [
      {
        method: 'GET',
        path: '/api/v1/approvals/queue',
        operationId: 'listApprovalQueue',
        roles: ['ADMIN'],
      },
      {
        method: 'POST',
        path: '/api/v1/workers/{workerId}/sos',
        operationId: 'triggerWorkerSos',
        roles: ['WORKER', 'ADMIN'],
      },
    ],
  };
}

test('1. Lockstep manifest, Express mounts, and OpenAPI routes pass with zero drift', () => {
  const report = checkWaveCRouteDrift(cleanFixture());
  assert.equal(report.status, 'PASS');
  assert.equal(report.zeroDrift, true);
  assert.equal(report.p0Count, 0);
  assert.equal(report.p1Count, 0);
  assert.equal(report.p2Count, 0);
  assert.deepEqual(report.findings, []);
});

test('2. OpenAPI route missing from server mounts flags UNMOUNTED_OPENAPI_PATH at P0', () => {
  const base = cleanFixture();
  const report = checkWaveCRouteDrift({
    ...base,
    openApiRoutes: [
      ...base.openApiRoutes,
      {
        method: 'POST',
        path: '/api/v1/workers/{workerId}/appeals',
        operationId: 'submitAppeal',
      },
    ],
  });

  assert.equal(report.status, 'FAIL');
  assert.equal(report.p0Count, 1);
  assert.equal(report.findings[0].code, 'UNMOUNTED_OPENAPI_PATH');
  assert.equal(report.findings[0].severity, 'P0');
});

test('3. Server route missing from OpenAPI flags UNDOCUMENTED_SERVER_ROUTE at P1', () => {
  const base = cleanFixture();
  const report = checkWaveCRouteDrift({
    ...base,
    serverRoutes: [
      ...base.serverRoutes,
      { method: 'GET', path: '/api/v1/agency/roster-summary', roles: ['AGENCY'] },
    ],
  });

  assert.equal(report.status, 'FAIL');
  assert.equal(report.p1Count, 1);
  assert.equal(report.findings[0].code, 'UNDOCUMENTED_SERVER_ROUTE');
  assert.equal(report.findings[0].severity, 'P1');
});

test('4. Manifest WIRED destination without server route flags FAKE_WIRED_WITHOUT_ROUTE at P0', () => {
  const base = cleanFixture();
  const report = checkWaveCRouteDrift({
    ...base,
    manifestRoutes: [
      ...base.manifestRoutes,
      {
        destinationId: 'agency.payout.export',
        role: 'AGENCY',
        status: 'WIRED',
        method: 'GET',
        path: '/api/v1/agency/payout-export',
      },
    ],
  });

  assert.equal(report.status, 'FAIL');
  assert.equal(report.p0Count, 1);
  assert.equal(report.findings[0].code, 'FAKE_WIRED_WITHOUT_ROUTE');
  assert.equal(report.findings[0].severity, 'P0');
});

test('5. HTTP method mismatch between OpenAPI and Server flags METHOD_MISMATCH at P1', () => {
  const base = cleanFixture();
  const report = checkWaveCRouteDrift({
    ...base,
    openApiRoutes: [
      base.openApiRoutes[0],
      {
        method: 'GET', // Server mounts POST
        path: '/api/v1/workers/{workerId}/sos',
        operationId: 'triggerWorkerSosWrongMethod',
      },
    ],
  });

  assert.equal(report.status, 'FAIL');
  assert.equal(report.p1Count, 1);
  assert.equal(report.findings[0].code, 'METHOD_MISMATCH');
  assert.equal(report.findings[0].severity, 'P1');
});

test('6. Duplicate route key on Server or OpenAPI flags DUPLICATE_ROUTE_KEY at P0', () => {
  const base = cleanFixture();
  const report = checkWaveCRouteDrift({
    ...base,
    serverRoutes: [
      ...base.serverRoutes,
      { method: 'GET', path: '/api/v1/approvals/queue', roles: ['ADMIN'] },
    ],
  });

  assert.equal(report.status, 'FAIL');
  assert.equal(report.p0Count, 1);
  assert.equal(report.findings[0].code, 'DUPLICATE_ROUTE_KEY');
  assert.equal(report.findings[0].severity, 'P0');
});

test('7. Documented health/static exemptions and legacy unaliased prefix checks behave cleanly', () => {
  const base = cleanFixture();
  const exemptReport = checkWaveCRouteDrift({
    ...base,
    serverRoutes: [
      ...base.serverRoutes,
      { method: 'GET', path: '/healthz' },
      { method: 'GET', path: '/favicon.ico' },
    ],
    exemptions: [
      { path: '/healthz', method: 'GET', reason: 'Kubernetes liveness probe' },
      { path: '/favicon.ico', method: '*', reason: 'Static browser icon' },
    ],
  });
  assert.equal(exemptReport.status, 'PASS');
  assert.equal(exemptReport.exemptedSkippedCount, 2);

  // Non-exempt legacy /api/ route flags P2 LEGACY_UNALIASED_PREFIX
  const legacyReport = checkWaveCRouteDrift({
    ...base,
    serverRoutes: [...base.serverRoutes, { method: 'GET', path: '/api/legacy-ping' }],
    openApiRoutes: [...base.openApiRoutes, { method: 'GET', path: '/api/legacy-ping' }],
  });
  assert.ok(
    legacyReport.findings.some(
      (f) => f.code === 'LEGACY_UNALIASED_PREFIX' && f.severity === 'P2'
    )
  );
});

test('8. Prototype-key safety handles __proto__/constructor safely and rejects invalid SYSTEM role', () => {
  const base = cleanFixture();
  const exemptionsDict = JSON.parse(
    '{"__proto__":"ignored","constructor":"ignored","/readyz":"Readiness check"}'
  ) as Record<string, string>;

  const report = checkWaveCRouteDrift({
    ...base,
    serverRoutes: [
      ...base.serverRoutes,
      { method: 'GET', path: '/readyz' },
      { method: 'GET', path: '/api/v1/__proto__/constructor' },
    ],
    openApiRoutes: [
      ...base.openApiRoutes,
      { method: 'GET', path: '/api/v1/__proto__/constructor' },
    ],
    exemptionReasonsByPath: exemptionsDict,
  });

  assert.equal(report.status, 'PASS');
  assert.equal(({} as Record<string, unknown>)['polluted'], undefined);

  assert.throws(
    () =>
      checkWaveCRouteDrift({
        ...base,
        serverRoutes: [
          {
            method: 'GET',
            path: '/api/v1/approvals/queue',
            roles: ['SYSTEM' as unknown as 'ADMIN'],
          },
        ],
      }),
    (err) =>
      err instanceof WaveCRouteDriftCheckerError &&
      err.code === 'UNAUTHORIZED_ACTOR_ROLE'
  );
});

test('9. Report findings and SHA-256 digest are completely invariant to input ordering', () => {
  const a = cleanFixture();
  const b: RouteDriftCheckInput = {
    manifestRoutes: [...a.manifestRoutes].reverse(),
    serverRoutes: [
      ...a.serverRoutes,
      { method: 'GET' as const, path: '/api/v1/unlisted-1' },
      { method: 'POST' as const, path: '/api/legacy-unaliased' },
    ].reverse(),
    openApiRoutes: [
      ...a.openApiRoutes,
      { method: 'DELETE' as const, path: '/api/v1/unmounted-1' },
    ].reverse(),
  };
  const bAlt: RouteDriftCheckInput = {
    manifestRoutes: [...b.manifestRoutes].reverse(),
    serverRoutes: [...b.serverRoutes].reverse(),
    openApiRoutes: [...b.openApiRoutes].reverse(),
  };

  const r1 = checkWaveCRouteDrift(b);
  const r2 = checkWaveCRouteDrift(bAlt);

  assert.deepEqual(r1.findings, r2.findings);
  assert.equal(r1.reportDigestSha256, r2.reportDigestSha256);
});

test('10. Report SHA-256 digest is deterministic and changes when routes change', () => {
  const r1 = checkWaveCRouteDrift(cleanFixture());
  const r2 = checkWaveCRouteDrift(cleanFixture());
  const base = cleanFixture();
  const modified: RouteDriftCheckInput = {
    ...base,
    serverRoutes: [
      { ...base.serverRoutes[0], path: '/api/v1/approvals/queue-v2' },
      ...base.serverRoutes.slice(1),
    ],
  };
  const r3 = checkWaveCRouteDrift(modified);

  assert.match(r1.reportDigestSha256, /^[0-9a-f]{64}$/);
  assert.equal(r1.reportDigestSha256, r2.reportDigestSha256);
  assert.notEqual(r1.reportDigestSha256, r3.reportDigestSha256);
});

// ---------------------------------------------------------------------------
// Turn 9 audit R-tests: an undocumented server method on a documented path must fail the gate
// ---------------------------------------------------------------------------
import { test as rTest } from 'node:test';

rTest('[V4-DRF-R1] Server POST on a path whose OpenAPI documents only GET is reported as UNDOCUMENTED_SERVER_ROUTE (gate FAIL)', () => {
  const roles = ['BUYER'] as const;
  const report = checkWaveCRouteDrift({
    manifestRoutes: [],
    serverRoutes: [
      { method: 'GET', path: '/api/v1/r-thing', roles: [...roles] },
      { method: 'POST', path: '/api/v1/r-thing', roles: [...roles] },
    ],
    openApiRoutes: [{ method: 'GET', path: '/api/v1/r-thing', roles: [...roles] }],
  } as never);
  assert.equal(report.status, 'FAIL');
  assert.ok(
    report.findings.some((f) => f.code === 'UNDOCUMENTED_SERVER_ROUTE' && f.method === 'POST' && f.canonicalPath === '/api/v1/r-thing'),
    'POST must be reported as undocumented'
  );
});

rTest('[V4-DRF-R2] Regression: exact server/OpenAPI method match on a path still PASSes', () => {
  const roles = ['BUYER'] as const;
  const report = checkWaveCRouteDrift({
    manifestRoutes: [],
    serverRoutes: [{ method: 'GET', path: '/api/v1/r-ok', roles: [...roles] }],
    openApiRoutes: [{ method: 'GET', path: '/api/v1/r-ok', roles: [...roles] }],
  } as never);
  assert.equal(report.status, 'PASS');
});
