import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LOCKED_API_ENDPOINTS,
  LOCKED_APP_ROLES,
  validateApiContractEnvelope,
} from './v4ContractLock';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

test('[PACK-W30-01] All 6 locked endpoint 200 & 503 contracts pass with valid payloads', () => {
  assert.deepEqual(LOCKED_APP_ROLES, ['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);
  assert.equal(LOCKED_API_ENDPOINTS.length, 6);

  const validCases = [
    {
      endpoint: '/api/health' as const,
      status: 200,
      payload: {
        status: 'ok',
        service: 'atithiops-api',
        databaseConnected: false,
        roles: [...LOCKED_APP_ROLES],
      },
    },
    {
      endpoint: '/api/v1/auth/login' as const,
      status: 200,
      payload: {
        ok: true,
        user: {
          sub: 'u-buyer-1',
          role: 'BUYER',
          tenantId: 'tenant-alpha',
        },
        audience: 'product-v1',
      },
    },
    {
      endpoint: '/api/v1/reports-exports/*' as const,
      status: 200,
      payload: {
        ok: true,
        jobs: [],
        live: false,
        workerFeePaise: 0,
      },
    },
    {
      endpoint: '/api/v1/finance-controls/*' as const,
      status: 200,
      payload: {
        ok: true,
        workerFeePaise: 0,
        live: false,
        configured: false,
      },
    },
    {
      endpoint: '/api/v1/ext-038/*' as const,
      status: 200,
      payload: {
        ok: true,
        items: [],
        workerFeePaise: 0,
      },
    },
    {
      endpoint: '/api/v1/wave-x/*' as const,
      status: 200,
      payload: {
        ok: true,
        workerFeePaise: 0,
        optIn: true,
      },
    },
  ];

  for (const item of validCases) {
    const res = validateApiContractEnvelope(item.endpoint, item.status, item.payload);
    assert.equal(
      res.ok,
      true,
      `Expected valid contract for ${item.endpoint}, got violations: ${res.violations.join('; ')}`
    );
  }

  // Every endpoint accepts explicit fail-closed 503 error envelope `{ ok: false, error, code? }`
  for (const endpoint of LOCKED_API_ENDPOINTS) {
    const err503 = validateApiContractEnvelope(endpoint, 503, {
      ok: false,
      error: 'PROVIDER_NOT_CONFIGURED',
      code: 'PROVIDER_NOT_CONFIGURED',
      live: false,
    });
    assert.equal(
      err503.ok,
      true,
      `Expected valid 503 envelope for ${endpoint}, got: ${err503.violations.join('; ')}`
    );
  }
});

test('[PACK-W30-02] Rejects missing required fields, SYSTEM role injection, non-zero worker fees, fake live: true, and broken 503 envelopes', () => {
  // 1. Missing required field fails
  const missingDbConn = validateApiContractEnvelope('/api/health', 200, {
    status: 'ok',
    service: 'atithiops-api',
  });
  assert.equal(missingDbConn.ok, false);
  assert.ok(missingDbConn.violations.some((v) => v.includes('MISSING_REQUIRED_FIELD')));

  // 2. SYSTEM role injection rejected (both user.role and nested roles array)
  const systemLogin = validateApiContractEnvelope('/api/v1/auth/login', 200, {
    ok: true,
    user: { sub: 'u-sys', role: 'SYSTEM', tenantId: 't-1' },
  });
  assert.equal(systemLogin.ok, false);
  assert.ok(systemLogin.violations.some((v) => v.includes('ROLE')));

  const systemInRolesArray = validateApiContractEnvelope('/api/v1/ext-038/*', 200, {
    ok: true,
    roles: ['ADMIN', 'SYSTEM'],
  });
  assert.equal(systemInRolesArray.ok, false);
  assert.ok(systemInRolesArray.violations.some((v) => v.includes('INVALID_ROLE_CONTRACT')));

  // 3. Non-zero worker fee rejected across finance-controls & wave-x
  const nonZeroFinance = validateApiContractEnvelope('/api/v1/finance-controls/*', 200, {
    ok: true,
    workerFeePaise: 500,
  });
  assert.equal(nonZeroFinance.ok, false);
  assert.ok(nonZeroFinance.violations.some((v) => v.includes('NON_ZERO_WORKER_FEE')));

  const nonZeroWaveX = validateApiContractEnvelope('/api/v1/wave-x/*', 200, {
    ok: true,
    workerFeePaise: -1,
  });
  assert.equal(nonZeroWaveX.ok, false);

  // 4. Fake live: true without configured adapter rejected
  const fakeLiveDefault = validateApiContractEnvelope('/api/v1/reports-exports/*', 200, {
    ok: true,
    live: true,
  });
  assert.equal(fakeLiveDefault.ok, false);
  assert.ok(fakeLiveDefault.violations.some((v) => v.includes('FAKE_LIVE_INTEGRATION_CLAIM')));

  const fakeLiveMismatch = validateApiContractEnvelope(
    '/api/v1/finance-controls/*',
    200,
    { ok: true, workerFeePaise: 0, live: true, configured: false },
    { adapterConfigured: true }
  );
  assert.equal(fakeLiveMismatch.ok, false);

  const honestConfiguredLive = validateApiContractEnvelope(
    '/api/v1/finance-controls/*',
    200,
    { ok: true, workerFeePaise: 0, live: true, configured: true },
    { adapterConfigured: true }
  );
  assert.equal(honestConfiguredLive.ok, true);

  // 5. Malformed 503 error envelope (missing ok: false or error) rejected
  const bad503 = validateApiContractEnvelope('/api/v1/finance-controls/*', 503, {
    ok: true,
    error: '',
  });
  assert.equal(bad503.ok, false);
  assert.ok(bad503.violations.some((v) => v.includes('INVALID_503_ENVELOPE')));
});

test('[PACK-W30-03] server/v4ContractLock.ts has zero SYSTEM role references, zero dark:*, and zero Vizag Pilot strings', () => {
  const srcPath = path.join(WORKSPACE_ROOT, 'server', 'v4ContractLock.ts');
  const src = readFileSync(srcPath, 'utf8');

  assert.equal(/\bSYSTEM\b/.test(src), false);
  assert.equal(/vizag\s+pilot/i.test(src), false);
  assert.equal(/(?:^|[\s"'`])dark:[a-zA-Z0-9_[\]#/.-]+/.test(src), false);
});
