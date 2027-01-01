import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CidrLockoutError,
  assertAdminIpNotLockedOut,
  extractClientIpFromRequest,
  isIpInCidr,
  parseCidr,
  parseIpAddress,
} from './v4CidrLockoutGuard';

test('01. Accurate IPv4 & IPv6 CIDR parsing and matching across /0../32 and /0../128 boundaries', () => {
  // IPv4 /24 boundary checks
  assert.equal(isIpInCidr('192.168.10.0', '192.168.10.0/24'), true);
  assert.equal(isIpInCidr('192.168.10.255', '192.168.10.0/24'), true);
  assert.equal(isIpInCidr('192.168.11.0', '192.168.10.0/24'), false);

  // IPv4 /32 exact host match
  assert.equal(isIpInCidr('203.0.113.7', '203.0.113.7/32'), true);
  assert.equal(isIpInCidr('203.0.113.8', '203.0.113.7/32'), false);

  // IPv6 /32, /64, /128 matching & RFC 5952 compression equivalence
  assert.equal(isIpInCidr('2001:0db8:0000:0001::abcd', '2001:db8::/32'), true);
  assert.equal(isIpInCidr('2001:db9::1', '2001:db8::/32'), false);
  assert.equal(isIpInCidr('2001:db8:cafe:1:dead:beef::1', '2001:db8:cafe:1::/64'), true);
  assert.equal(isIpInCidr('2001:db8:cafe:2::1', '2001:db8:cafe:1::/64'), false);
  assert.equal(isIpInCidr('::1', '::1/128'), true);
  assert.equal(isIpInCidr('::2', '::1/128'), false);

  // Explicit /0 override succeeds when caller explicitly opts in
  const openV4 = parseCidr('0.0.0.0/0', { allowOpenAllZeroCidr: true });
  const openV6 = parseCidr('::/0', { allowOpenAllZeroCidr: true });
  assert.equal(isIpInCidr('8.8.8.8', openV4), true);
  assert.equal(isIpInCidr('2001:db8::1', openV6), true);
});

test('02. Bidirectional IPv4-mapped IPv6 (::ffff:a.b.c.d) normalization and CIDR matching', () => {
  const mappedDec = parseIpAddress('::ffff:203.0.113.42');
  const mappedHex = parseIpAddress('::ffff:cb00:712a');

  assert.equal(mappedDec.family, 6);
  assert.equal(mappedDec.isIpv4MappedIpv6, true);
  assert.equal(mappedDec.unmappedIpv4Normalized, '203.0.113.42');
  assert.equal(mappedHex.normalized, '::ffff:203.0.113.42');
  assert.equal(mappedHex.unmappedIpv4Normalized, '203.0.113.42');

  // Mapped IPv6 client matched against IPv4 CIDR rule
  assert.equal(isIpInCidr('::ffff:203.0.113.42', '203.0.113.0/24'), true);
  assert.equal(isIpInCidr('::ffff:cb00:712a', '203.0.113.0/24'), true);
  assert.equal(isIpInCidr('::ffff:203.0.114.42', '203.0.113.0/24'), false);

  // Plain IPv4 client matched against ::ffff:203.0.113.0/120 rule
  assert.equal(isIpInCidr('203.0.113.42', '::ffff:203.0.113.0/120'), true);
  assert.equal(isIpInCidr('203.0.114.42', '::ffff:203.0.113.0/120'), false);
});

test('03. Rejects malformed CIDRs, non-canonical host-bit CIDRs, zone IDs, and wildcard /0 without override', () => {
  // Unrestricted /0 rejected by default
  for (const wildcardCidr of ['0.0.0.0/0', '::/0']) {
    assert.throws(
      () => parseCidr(wildcardCidr),
      (err: unknown) => err instanceof CidrLockoutError && err.code === 'WILDCARD_CIDR_FORBIDDEN'
    );
  }

  // Non-canonical CIDRs (host bits set) rejected
  for (const nonCanonical of ['203.0.113.5/24', '10.1.0.0/8', '2001:db8::1/64']) {
    assert.throws(
      () => parseCidr(nonCanonical),
      (err: unknown) => err instanceof CidrLockoutError && err.code === 'NON_CANONICAL_CIDR',
      `Non-canonical CIDR "${nonCanonical}" must fail closed`
    );
  }

  // Malformed CIDRs rejected
  const malformedInputs = [
    '',
    '203.0.113.5',
    '203.0.113.0/33',
    '2001:db8::/129',
    '203.0.113.0/-1',
    '203.0.113.0/08',
    '010.0.0.0/8',
    '203.0.113.0/24/32',
    'fe80::1%eth0/64',
    '203.0.113.0/abc',
    'not-an-ip/24',
  ];
  for (const bad of malformedInputs) {
    assert.throws(
      () => parseCidr(bad),
      (err: unknown) => err instanceof CidrLockoutError && err.code === 'MALFORMED_CIDR',
      `Malformed CIDR "${bad}" must fail closed`
    );
  }
});

test('04. Rightmost trusted proxy hop defeats spoofed X-Forwarded-For headers', () => {
  const trustedProxies = ['10.0.0.0/8', '::ffff:127.0.0.1/128'];

  // 4a: Untrusted direct peer CANNOT spoof X-Forwarded-For
  const untrustedPeer = extractClientIpFromRequest(
    {
      headers: { 'x-forwarded-for': '198.51.100.77' },
      socket: { remoteAddress: '192.0.2.55' },
    },
    { trustedProxies }
  );
  assert.equal(untrustedPeer.ok, true);
  if (untrustedPeer.ok) {
    assert.equal(untrustedPeer.clientIp, '192.0.2.55');
    assert.equal(untrustedPeer.usedForwardedFor, false);
  }

  // 4b: Behind trusted proxies, client spoofed leftmost IP (198.51.100.1) MUST be ignored
  // Real proxy appended true client IP (203.0.113.9), then internal hop (10.20.30.40) -> edge LB (10.0.0.5)
  const behindProxy = extractClientIpFromRequest(
    {
      headers: { 'x-forwarded-for': '198.51.100.1, 203.0.113.9, 10.20.30.40' },
      socket: { remoteAddress: '::ffff:10.0.0.5' },
    },
    { trustedProxies }
  );
  assert.equal(behindProxy.ok, true);
  if (behindProxy.ok) {
    assert.equal(behindProxy.clientIp, '203.0.113.9');
    assert.equal(behindProxy.usedForwardedFor, true);
  }

  // 4c: Malformed IP at untrusted hop fails closed instead of falling through to left spoofed entries
  const poisonedHop = extractClientIpFromRequest(
    {
      headers: { 'x-forwarded-for': '203.0.113.9, garbage-hop, 10.0.0.2' },
      socket: { remoteAddress: '10.0.0.5' },
    },
    { trustedProxies }
  );
  assert.equal(poisonedHop.ok, false);
  if (!poisonedHop.ok) {
    assert.equal(poisonedHop.code, 'MALFORMED_XFF_HOP');
  }
});

test('05. assertAdminIpNotLockedOut prevents self-lockout with 422 SELF_LOCKOUT_PREVENTED and validates IPv4/IPv6 rules', () => {
  // 5a: Valid update keeping current admin IP (including ::ffff: mapped form) inside ALLOW rule
  const validRes = assertAdminIpNotLockedOut('::ffff:198.51.100.25', [
    { cidr: '198.51.100.0/24', effect: 'ALLOW', label: 'Mumbai HQ' },
    { cidr: '2001:db8:cafe::/48', effect: 'ALLOW', label: 'IPv6 Office' },
  ]);
  assert.equal(validRes.allowed, true);
  assert.equal(validRes.normalizedAdminIp, '198.51.100.25');
  assert.deepEqual(validRes.matchedAllowCidrs, ['198.51.100.0/24']);

  // 5b: Proposed rule excluding current admin IP throws 422 SELF_LOCKOUT_PREVENTED
  assert.throws(
    () => assertAdminIpNotLockedOut('198.51.100.25', ['203.0.113.0/24']),
    (err: unknown) =>
      err instanceof CidrLockoutError &&
      err.status === 422 &&
      err.code === 'SELF_LOCKOUT_PREVENTED'
  );

  // 5c: DENY rule covering current admin IP overrides broad ALLOW and triggers 422 SELF_LOCKOUT_PREVENTED
  assert.throws(
    () =>
      assertAdminIpNotLockedOut('2001:db8:cafe::42', [
        { cidr: '2001:db8:cafe::/48', effect: 'ALLOW' },
        { cidr: '2001:db8:cafe::42/128', effect: 'DENY' },
      ]),
    (err: unknown) =>
      err instanceof CidrLockoutError &&
      err.status === 422 &&
      err.code === 'SELF_LOCKOUT_PREVENTED'
  );

  // 5d: Empty / disabled-only ACL throws 422 SELF_LOCKOUT_PREVENTED
  assert.throws(
    () =>
      assertAdminIpNotLockedOut('198.51.100.25', [
        { cidr: '198.51.100.0/24', effect: 'ALLOW', enabled: false },
      ]),
    (err: unknown) =>
      err instanceof CidrLockoutError &&
      err.status === 422 &&
      err.code === 'SELF_LOCKOUT_PREVENTED'
  );

  // 5e: Invalid rule in proposedRules still fails strict CIDR validation (400 NON_CANONICAL_CIDR)
  assert.throws(
    () => assertAdminIpNotLockedOut('198.51.100.25', ['198.51.100.25/24']),
    (err: unknown) =>
      err instanceof CidrLockoutError && err.status === 400 && err.code === 'NON_CANONICAL_CIDR'
  );
});
