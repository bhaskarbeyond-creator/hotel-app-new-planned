/**
 * Regression tests for the webhook egress guard (audit finding P0-4).
 *
 * These are the JS half of the fix; `db/migrations/033z_webhook_egress_guard.sql` is the SQL half
 * (string-level CHECK + per-tenant host allowlist) and is covered by the PG16 suite. Every case
 * below is a URL that the pre-hardening `target_url ~ '^https://'` check accepted.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WAVE_C_WEBHOOK_MAX_REDIRECTS,
  assessWaveCWebhookRedirect,
  assessWaveCWebhookTarget,
  describeWaveCWebhookRejection,
  isWaveCBlockedIpv4,
  isWaveCBlockedIpv6,
  isWaveCBlockedWebhookAddress,
  isWaveCBlockedWebhookHostname,
  isWaveCWebhookHostAllowed,
  type WaveCWebhookDnsEntry,
} from './waveCWebhookEgressGuard';

const PUBLIC_LOOKUP = async (): Promise<WaveCWebhookDnsEntry[]> => [
  { address: '93.184.216.34', family: 4 },
  { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
];

function lookupReturning(...addresses: string[]) {
  return async (): Promise<WaveCWebhookDnsEntry[]> =>
    addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
}

test('[WCC-WEBHOOK-01] scheme and credential smuggling are refused', async () => {
  for (const target of [
    'http://hooks.example.com/notify',
    'ftp://hooks.example.com/notify',
    'gopher://hooks.example.com/notify',
    'file:///etc/passwd',
    '//hooks.example.com/notify',
    'javascript:alert(1)',
  ]) {
    const result = await assessWaveCWebhookTarget(target, { lookup: PUBLIC_LOOKUP });
    assert.equal(result.ok, false, target);
    if (!result.ok) assert.equal(result.code, 'WEBHOOK_TARGET_SCHEME_FORBIDDEN', target);
  }

  for (const target of [
    'https://user:pass@hooks.example.com/notify',
    'https://user@hooks.example.com/notify',
    'https://:secret@hooks.example.com/notify',
  ]) {
    const result = await assessWaveCWebhookTarget(target, { lookup: PUBLIC_LOOKUP });
    assert.equal(result.ok, false, target);
    if (!result.ok) assert.equal(result.code, 'WEBHOOK_TARGET_CREDENTIALS_FORBIDDEN', target);
  }
});

test('[WCC-WEBHOOK-02] loopback, RFC1918, link-local and metadata IP literals are refused', async () => {
  const literal = [
    'https://127.0.0.1/notify',
    'https://127.0.0.1:8443/notify',
    'https://[::1]/notify',
    'https://[0:0:0:0:0:0:0:1]/notify',
    'https://169.254.169.254/latest/meta-data/iam/security-credentials/',
    'https://10.0.0.5/notify',
    'https://172.16.4.9/notify',
    'https://192.168.1.10/notify',
    'https://[fd00::1]/notify',
    'https://[fe80::1]/notify',
    'https://[::ffff:127.0.0.1]/notify',
    'https://0.0.0.0/notify',
  ];
  for (const target of literal) {
    const result = await assessWaveCWebhookTarget(target, { lookup: PUBLIC_LOOKUP });
    assert.equal(result.ok, false, target);
    if (!result.ok) assert.equal(result.code, 'WEBHOOK_TARGET_IP_LITERAL_FORBIDDEN', target);
  }
});

test('[WCC-WEBHOOK-03] internal and metadata host names are refused before DNS', async () => {
  const hosts = [
    'https://localhost/notify',
    'https://api.localhost/notify',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://metadata.goog/',
    'https://instance-data/latest/',
    'https://billing.internal/notify',
    'https://redis.local/notify',
    'https://service.home.arpa/notify',
    'https://10.0.0.1.nip.io/notify'.replace('10.0.0.1.nip.io', 'thing.intranet'),
  ];
  for (const target of hosts) {
    const result = await assessWaveCWebhookTarget(target, { lookup: PUBLIC_LOOKUP });
    assert.equal(result.ok, false, target);
    if (!result.ok) assert.equal(result.code, 'WEBHOOK_TARGET_INTERNAL_HOST_FORBIDDEN', target);
  }
  assert.equal(isWaveCBlockedWebhookHostname('localhost'), true);
  assert.equal(isWaveCBlockedWebhookHostname('hooks.example.com'), false);
});

test('[WCC-WEBHOOK-04] a public name that RESOLVES to a private address is refused (post-DNS)', async () => {
  const cases: Array<[string, string]> = [
    ['https://rebind.example.com/notify', '127.0.0.1'],
    ['https://rebind.example.com/notify', '10.1.2.3'],
    ['https://rebind.example.com/notify', '172.20.0.9'],
    ['https://rebind.example.com/notify', '192.168.0.7'],
    ['https://rebind.example.com/notify', '169.254.169.254'],
    ['https://rebind.example.com/notify', '::1'],
    ['https://rebind.example.com/notify', 'fd12:3456::1'],
    ['https://rebind.example.com/notify', '::ffff:192.168.1.1'],
  ];
  for (const [target, address] of cases) {
    const result = await assessWaveCWebhookTarget(target, { lookup: lookupReturning(address) });
    assert.equal(result.ok, false, `${target} -> ${address}`);
    if (!result.ok) assert.equal(result.code, 'WEBHOOK_TARGET_PRIVATE_ADDRESS', `${target} -> ${address}`);
  }

  // One poisoned answer in a round-robin set is enough to reject the whole target.
  const mixed = await assessWaveCWebhookTarget('https://rebind.example.com/notify', {
    lookup: lookupReturning('93.184.216.34', '10.0.0.1'),
  });
  assert.equal(mixed.ok, false);
  if (!mixed.ok) assert.equal(mixed.code, 'WEBHOOK_TARGET_PRIVATE_ADDRESS');

  // Empty or failing resolution fails closed.
  const empty = await assessWaveCWebhookTarget('https://nxdomain.example.com/notify', {
    lookup: async () => [],
  });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.code, 'WEBHOOK_TARGET_DNS_FAILED');
  const failing = await assessWaveCWebhookTarget('https://boom.example.com/notify', {
    lookup: async () => {
      throw new Error('EAI_AGAIN');
    },
  });
  assert.equal(failing.ok, false);
  if (!failing.ok) assert.equal(failing.code, 'WEBHOOK_TARGET_DNS_FAILED');
});

test('[WCC-WEBHOOK-05] a public target is accepted and its addresses are pinned', async () => {
  const result = await assessWaveCWebhookTarget('https://hooks.example.com/notify?tenant=a', {
    lookup: PUBLIC_LOOKUP,
  });
  assert.equal(result.ok, true, result.ok ? '' : result.error);
  if (result.ok) {
    assert.equal(result.hostname, 'hooks.example.com');
    assert.equal(result.pinned.length, 2);
    assert.deepEqual(
      result.pinned.map((entry) => entry.address),
      ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946']
    );
  }
});

test('[WCC-WEBHOOK-06] the tenant host allowlist is enforced when present', async () => {
  const allowlist = ['hooks.partner.com', '*.webhooks.example.net'];
  assert.equal(isWaveCWebhookHostAllowed('hooks.partner.com', allowlist), true);
  assert.equal(isWaveCWebhookHostAllowed('api.webhooks.example.net', allowlist), true);
  assert.equal(isWaveCWebhookHostAllowed('webhooks.example.net', allowlist), false, 'bare suffix must not match *.suffix');
  assert.equal(isWaveCWebhookHostAllowed('evil.com', allowlist), false);

  const denied = await assessWaveCWebhookTarget('https://evil.com/notify', { lookup: PUBLIC_LOOKUP, allowlist });
  assert.equal(denied.ok, false);
  if (!denied.ok) {
    assert.equal(denied.code, 'WEBHOOK_TARGET_NOT_ALLOWLISTED');
    assert.equal(denied.status, 403);
  }
  const allowed = await assessWaveCWebhookTarget('https://hooks.partner.com/notify', {
    lookup: PUBLIC_LOOKUP,
    allowlist,
  });
  assert.equal(allowed.ok, true);
});

test('[WCC-WEBHOOK-07] redirects are capped and every hop is re-vetted', async () => {
  assert.equal(WAVE_C_WEBHOOK_MAX_REDIRECTS, 2);

  const first = await assessWaveCWebhookRedirect({
    location: 'https://cdn.example.com/notify',
    hop: 1,
    options: { lookup: PUBLIC_LOOKUP },
  });
  assert.equal(first.ok, true);

  const tooMany = await assessWaveCWebhookRedirect({
    location: 'https://cdn.example.com/notify',
    hop: 3,
    options: { lookup: PUBLIC_LOOKUP },
  });
  assert.equal(tooMany.ok, false);
  if (!tooMany.ok) {
    assert.equal(tooMany.code, 'WEBHOOK_REDIRECT_LIMIT_EXCEEDED');
    assert.equal(tooMany.status, 502);
  }

  // A hop that points at the metadata service is refused exactly like a direct target.
  const rebound = await assessWaveCWebhookRedirect({
    location: 'https://169.254.169.254/latest/meta-data/',
    hop: 1,
    options: { lookup: PUBLIC_LOOKUP },
  });
  assert.equal(rebound.ok, false);
  if (!rebound.ok) assert.equal(rebound.code, 'WEBHOOK_TARGET_IP_LITERAL_FORBIDDEN');

  const reboundDns = await assessWaveCWebhookRedirect({
    location: 'https://rebind.example.com/notify',
    hop: 2,
    options: { lookup: lookupReturning('127.0.0.1') },
  });
  assert.equal(reboundDns.ok, false);
  if (!reboundDns.ok) assert.equal(reboundDns.code, 'WEBHOOK_TARGET_PRIVATE_ADDRESS');

  const missing = await assessWaveCWebhookRedirect({ location: '', hop: 1, options: { lookup: PUBLIC_LOOKUP } });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.code, 'WEBHOOK_REDIRECT_INVALID');

  const badHop = await assessWaveCWebhookRedirect({
    location: 'https://cdn.example.com/notify',
    hop: 0,
    options: { lookup: PUBLIC_LOOKUP },
  });
  assert.equal(badHop.ok, false);
  if (!badHop.ok) assert.equal(badHop.code, 'WEBHOOK_REDIRECT_INVALID');
});

test('[WCC-WEBHOOK-08] address classifiers cover v4/v6 edge cases and fail closed', () => {
  for (const address of ['127.0.0.1', '10.1.1.1', '172.31.255.254', '192.168.5.4', '169.254.169.254', '0.0.0.0', '224.0.0.1', '255.255.255.255', '100.64.0.1']) {
    assert.equal(isWaveCBlockedIpv4(address), true, address);
  }
  for (const address of ['8.8.8.8', '93.184.216.34', '172.32.0.1', '1.1.1.1']) {
    assert.equal(isWaveCBlockedIpv4(address), false, address);
  }
  for (const address of ['::1', '::', 'fd00::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '64:ff9b::10.0.0.1', '2002:0a00:0001::']) {
    assert.equal(isWaveCBlockedIpv6(address), true, address);
  }
  for (const address of ['2606:2800:220:1:248:1893:25c8:1946', '2001:4860:4860::8888']) {
    assert.equal(isWaveCBlockedIpv6(address), false, address);
  }
  // Anything that is not a recognisable address is refused.
  assert.equal(isWaveCBlockedWebhookAddress('not-an-ip'), true);
  assert.equal(isWaveCBlockedWebhookAddress(''), true);
  assert.equal(isWaveCBlockedWebhookAddress('93.184.216.34'), false);
});

test('[WCC-WEBHOOK-09] non-standard ports are refused; refusal payloads are structured', async () => {
  const oddPort = await assessWaveCWebhookTarget('https://hooks.example.com:6379/notify', { lookup: PUBLIC_LOOKUP });
  assert.equal(oddPort.ok, false);
  if (!oddPort.ok) {
    assert.equal(oddPort.code, 'WEBHOOK_TARGET_HOST_FORBIDDEN');
    const payload = describeWaveCWebhookRejection(oddPort);
    assert.equal(payload.ok, false);
    assert.equal(payload.layer, 'webhook_egress_guard');
    assert.equal(payload.code, 'WEBHOOK_TARGET_HOST_FORBIDDEN');
  }
  const allowedPort = await assessWaveCWebhookTarget('https://hooks.example.com:8443/notify', { lookup: PUBLIC_LOOKUP });
  assert.equal(allowedPort.ok, true);
});

test('[WCC-WEBHOOK-10] the Teredo 2001::/32 prefix is blocked explicitly', async () => {
  // Teredo addresses carry an obfuscated IPv4 client address inside 2001::/32; the guard's
  // documentation-prefix check (2001:0db8) does NOT cover this range, so it is refused explicitly.
  for (const teredo of [
    '2001::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '2001:0000:0000:0000:0000:0000:0000:0001',
  ]) {
    assert.equal(isWaveCBlockedIpv6(teredo), true, teredo);
  }
  const teredoTarget = await assessWaveCWebhookTarget(
    'https://hooks.example.com/notify',
    { lookup: lookupReturning('2001:0:4136:e378:8000:63bf:3fff:fdd2') }
  );
  assert.equal(teredoTarget.ok, false);
  if (!teredoTarget.ok) {
    assert.equal(teredoTarget.code, 'WEBHOOK_TARGET_PRIVATE_ADDRESS');
  }
  // A genuine public address in the same /16-looking neighbourhood is still allowed.
  const publicTarget = await assessWaveCWebhookTarget(
    'https://hooks.example.com/notify',
    { lookup: lookupReturning('2001:4860:4860::8888') }
  );
  assert.equal(publicTarget.ok, true);
});
