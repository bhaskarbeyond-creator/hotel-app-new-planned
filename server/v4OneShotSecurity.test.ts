import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';

test('Composition root mounts six slices, GM25 health and pre-auth OTP guard', async () => {
  const server = createAtithiOpsServer({ nodeEnv: 'test', databaseUrl: '', logLevel: 'silent', gm25TrustedProxyIps: [] });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    for (const path of [
      '/api/v1/final-ops/admin/summary',
      '/api/v1/final-ops/agency/home',
      '/api/v1/final-ops/buyer/summary',
      '/api/v1/standby-callouts/batches',
      '/api/v1/standby-callouts/reliability?view=captains',
      '/api/v1/governance-settings/settings',
    ]) {
      const response = await fetch(base + path);
      assert.equal(response.status, 401, path);
    }
    assert.equal((await fetch(base + '/api/v1/gm25/livez')).status, 200);
    assert.equal((await fetch(base + '/api/v1/gm25/readyz')).status, 503);
    const csrf = await fetch(base + '/api/v1/public/csrf');
    assert.equal(csrf.status, 200);
    assert.match(csrf.headers.get('set-cookie') ?? '', /^__Host-ao_public_csrf=.*; Secure; HttpOnly; SameSite=Lax; Path=\//);
    assert.equal(typeof (await csrf.json()).csrfToken, 'string');
    assert.equal((await fetch(base + '/api/v1/public/demo-requests', {
      method: 'POST', headers: { Origin: 'https://foreign.example', 'Content-Type': 'application/json' }, body: '{}',
    })).status, 403);
    // Untrusted forwarding headers cannot override expected origin or evade
    // the per-source limit; five failed same-origin requests exhaust the bucket.
    const forgedOrigin = await fetch(base + '/api/v1/public/demo-requests', {
      method: 'POST', headers: {
        Origin: 'https://foreign.example', 'X-Forwarded-Host': 'foreign.example',
        'X-Forwarded-Proto': 'https', 'Content-Type': 'application/json'
      }, body: '{}',
    });
    assert.equal(forgedOrigin.status, 403);
    assert.equal((await forgedOrigin.json()).error, 'ORIGIN_FORBIDDEN');
    for (let n = 1; n <= 6; n++) {
      const response = await fetch(base + '/api/v1/public/demo-requests', {
        method: 'POST', headers: {
          Origin: base, 'X-Forwarded-For': '192.0.2.' + n,
          'Content-Type': 'application/json',
        }, body: '{}',
      });
      assert.equal(response.status, n <= 5 ? 403 : 429);
      assert.equal((await response.json()).error, n <= 5 ? 'CSRF_INVALID' : 'RATE_LIMIT_EXCEEDED');
    }
    for (const [path, body] of [
      ['/api/wave-r/auth/otp-request', { channel: 'PHONE', destination: '+919876543210', tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }],
      ['/api/wave-r/auth/otp-verify', { challengeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', otp: '123456', tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }],
    ] as const) {
      for (const rejected of [
        { Authorization: 'Basic invalid' },
        { Cookie: '__Host-ao_session=invalid' },
        { Authorization: 'Bearer invalid.token', Cookie: '__Host-ao_session=invalid' },
      ]) {
        const response = await fetch(base + path, {
          method: 'POST', headers: { 'Content-Type': 'application/json', ...rejected } as Record<string,string>, body: JSON.stringify(body),
        });
        assert.equal(response.status, 401, path);
      }
      const anonymous = await fetch(base + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      assert.equal(anonymous.status, 503, path);
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    await Promise.all([server.shutdownGm25(), server.shutdownGm25()]);
  }
});
