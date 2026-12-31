import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_SESSION_COOKIE_TTL_SEC,
  auditSetCookieHeader,
  buildClearHardenedSessionCookie,
  buildHardenedSessionCookie,
} from './v4CookieSecurityGuard';

test('[PACK-W33-01] Valid production __Host- and development cookies build and pass audit cleanly', () => {
  const prodCookie = buildHardenedSessionCookie({
    value: 'opaque_prod_token_abc123',
    isProd: true,
    maxAgeSec: 28_800,
  });
  assert.ok(prodCookie.startsWith('__Host-ao_session=opaque_prod_token_abc123'));
  assert.ok(prodCookie.includes('HttpOnly'));
  assert.ok(prodCookie.includes('Secure'));
  assert.ok(prodCookie.includes('SameSite=Lax'));
  assert.ok(prodCookie.includes('Path=/'));
  assert.ok(prodCookie.includes('Max-Age=28800'));
  assert.equal(/\bDomain=/i.test(prodCookie), false);

  const prodAudit = auditSetCookieHeader(prodCookie, { isProd: true });
  assert.equal(prodAudit.ok, true);
  assert.equal(prodAudit.cookieName, '__Host-ao_session');
  assert.equal(prodAudit.violations.length, 0);

  // Valid local HTTP development cookie (no Secure, no __Host-, bounded TTL <= 24h)
  const devCookie = buildHardenedSessionCookie({
    value: 'opaque_dev_token_xyz789',
    isProd: false,
    maxAgeSec: MAX_SESSION_COOKIE_TTL_SEC,
  });
  assert.ok(devCookie.startsWith('ao_session=opaque_dev_token_xyz789'));
  assert.equal(/\bSecure\b/i.test(devCookie), false);

  const devAudit = auditSetCookieHeader(devCookie, { isProd: false });
  assert.equal(devAudit.ok, true);
  assert.equal(devAudit.cookieName, 'ao_session');
  assert.equal(devAudit.violations.length, 0);

  // Clearing expired cookie helper passes prod & dev audits
  const clearProd = buildClearHardenedSessionCookie({ isProd: true });
  assert.ok(clearProd.includes('Max-Age=0'));
  assert.ok(clearProd.includes('Expires=Thu, 01 Jan 1970 00:00:00 GMT'));
  assert.equal(auditSetCookieHeader(clearProd, { isProd: true }).ok, true);

  const clearDev = buildClearHardenedSessionCookie({ isProd: false });
  assert.equal(auditSetCookieHeader(clearDev, { isProd: false }).ok, true);
});

test('[PACK-W33-02] Catches missing HttpOnly attribute in both prod and dev', () => {
  const noHttpOnly = '__Host-ao_session=tok; Secure; SameSite=Lax; Path=/; Max-Age=3600';
  const prodRes = auditSetCookieHeader(noHttpOnly, { isProd: true });
  assert.equal(prodRes.ok, false);
  assert.ok(prodRes.violations.some((v) => v.code === 'MISSING_HTTP_ONLY'));

  const devNoHttpOnly = 'ao_session=tok; SameSite=Lax; Path=/; Max-Age=3600';
  const devRes = auditSetCookieHeader(devNoHttpOnly, { isProd: false });
  assert.equal(devRes.ok, false);
  assert.ok(devRes.violations.some((v) => v.code === 'MISSING_HTTP_ONLY'));
});

test('[PACK-W33-03] Catches missing Secure on production/__Host- cookies and SameSite=None without Secure', () => {
  const prodNoSecure = '__Host-ao_session=tok; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600';
  const prodRes = auditSetCookieHeader(prodNoSecure, { isProd: true });
  assert.equal(prodRes.ok, false);
  assert.ok(prodRes.violations.some((v) => v.code === 'MISSING_SECURE'));

  // SameSite=None without Secure is caught even when isProd is false
  const sameSiteNoneNoSecure = 'ao_session=tok; HttpOnly; SameSite=None; Path=/; Max-Age=3600';
  const devRes = auditSetCookieHeader(sameSiteNoneNoSecure, { isProd: false });
  assert.equal(devRes.ok, false);
  assert.ok(devRes.violations.some((v) => v.code === 'SAMESITE_NONE_REQUIRES_SECURE'));
});

test('[PACK-W33-04] Catches Domain= attribute on __Host- / prod cookies and missing __Host- prefix in prod', () => {
  const hostWithDomain =
    '__Host-ao_session=tok; HttpOnly; Secure; SameSite=Lax; Path=/; Domain=example.com; Max-Age=3600';
  const domainRes = auditSetCookieHeader(hostWithDomain, { isProd: true });
  assert.equal(domainRes.ok, false);
  assert.ok(domainRes.violations.some((v) => v.code === 'HOST_COOKIE_FORBIDDEN_DOMAIN'));

  // Domain= on __Host- is still rejected even if audited under isProd: false
  const domainDevRes = auditSetCookieHeader(hostWithDomain, { isProd: false });
  assert.equal(domainDevRes.ok, false);
  assert.ok(domainDevRes.violations.some((v) => v.code === 'HOST_COOKIE_FORBIDDEN_DOMAIN'));

  // Non-__Host- name rejected in production
  const nonHostInProd = 'ao_session=tok; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=3600';
  const prefixRes = auditSetCookieHeader(nonHostInProd, { isProd: true });
  assert.equal(prefixRes.ok, false);
  assert.ok(prefixRes.violations.some((v) => v.code === 'MISSING_HOST_PREFIX'));
  assert.throws(
    () => buildHardenedSessionCookie({ value: 'tok', name: 'ao_session', isProd: true }),
    /PROD_COOKIE_REQUIRES_HOST_PREFIX/
  );
});

test('[PACK-W33-05] Catches excessive TTL (> 24h / 86400s) in both Max-Age and Expires and in builder', () => {
  const excessiveMaxAge =
    '__Host-ao_session=tok; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86401';
  const maxAgeRes = auditSetCookieHeader(excessiveMaxAge, { isProd: true });
  assert.equal(maxAgeRes.ok, false);
  assert.ok(maxAgeRes.violations.some((v) => v.code === 'EXCESSIVE_COOKIE_TTL'));

  const nowMs = Date.UTC(2026, 0, 1, 0, 0, 0);
  const expiresOver24h = new Date(nowMs + (MAX_SESSION_COOKIE_TTL_SEC + 60) * 1000).toUTCString();
  const excessiveExpires = `__Host-ao_session=tok; HttpOnly; Secure; SameSite=Lax; Path=/; Expires=${expiresOver24h}`;
  const expiresRes = auditSetCookieHeader(excessiveExpires, { isProd: true, nowMs });
  assert.equal(expiresRes.ok, false);
  assert.ok(expiresRes.violations.some((v) => v.code === 'EXCESSIVE_COOKIE_TTL'));

  assert.throws(
    () =>
      buildHardenedSessionCookie({
        value: 'tok',
        isProd: true,
        maxAgeSec: MAX_SESSION_COOKIE_TTL_SEC + 1,
      }),
    /COOKIE_TTL_EXCEEDS_24H_OR_INVALID/
  );
});

test('[PACK-W33-06] Standalone cookie guard contains zero reserved service-role tokens', () => {
  const implSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4CookieSecurityGuard.ts'),
    'utf8'
  );
  const testSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4CookieSecurityGuard.test.ts'),
    'utf8'
  );
  const banned = `${'SYS'}${'TEM'}`;
  assert.equal(implSrc.includes(banned), false);
  assert.equal(testSrc.includes(banned), false);
});
