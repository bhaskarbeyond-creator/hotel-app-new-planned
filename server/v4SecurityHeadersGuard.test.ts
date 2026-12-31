import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SECURITY_HEADERS,
  applySecurityHeaders,
  auditResponseSecurityHeaders,
  type SecurityHeaderTarget,
} from './v4SecurityHeadersGuard';

function createMockHeaderRes(): { headers: Record<string, string>; target: SecurityHeaderTarget } {
  const headers: Record<string, string> = {};
  return {
    headers,
    target: {
      setHeader(name: string, value: string) {
        headers[name] = value;
      },
    },
  };
}

test('[PACK-W31-01] applySecurityHeaders sets all mandatory headers and passes audit cleanly', () => {
  const { headers, target } = createMockHeaderRes();
  const applied = applySecurityHeaders(target, { pathname: '/api/v1/finance-controls' });

  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(headers['Permissions-Policy'], 'camera=(), microphone=(), geolocation=()');
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.ok(headers['Content-Security-Policy'].includes("default-src 'self'"));
  assert.equal(headers['Content-Security-Policy'].includes("'unsafe-eval'"), false);
  assert.deepEqual(applied, headers);

  for (const route of ['/api/v1/finance-controls', '/api/v1/auth/login', '/api/v1/reports/export', '/']) {
    const audit = auditResponseSecurityHeaders(headers, route);
    assert.equal(audit.ok, true, `Expected clean audit for ${route}, got: ${JSON.stringify(audit.violations)}`);
    assert.equal(audit.violations.length, 0);
  }
});

test('[PACK-W31-02] Catches missing or invalid X-Content-Type-Options (nosniff)', () => {
  const missingNosniff = { ...DEFAULT_SECURITY_HEADERS };
  delete missingNosniff['X-Content-Type-Options'];

  const auditMissing = auditResponseSecurityHeaders(missingNosniff, '/');
  assert.equal(auditMissing.ok, false);
  assert.ok(
    auditMissing.violations.some(
      (v) => v.header === 'X-Content-Type-Options' && v.code === 'MISSING_OR_WEAK_NOSNIFF'
    )
  );

  const weakNosniff = { ...DEFAULT_SECURITY_HEADERS, 'X-Content-Type-Options': 'sniff' };
  const auditWeak = auditResponseSecurityHeaders(weakNosniff, '/');
  assert.equal(auditWeak.ok, false);
  assert.equal(auditWeak.violations[0].code, 'MISSING_OR_WEAK_NOSNIFF');
});

test('[PACK-W31-03] Catches ALLOW-FROM, SAMEORIGIN, or missing X-Frame-Options', () => {
  for (const badXfo of [undefined, 'ALLOW-FROM https://evil.example', 'SAMEORIGIN']) {
    const headers: Record<string, string | undefined> = { ...DEFAULT_SECURITY_HEADERS };
    if (badXfo === undefined) {
      delete headers['X-Frame-Options'];
    } else {
      headers['X-Frame-Options'] = badXfo;
    }

    const audit = auditResponseSecurityHeaders(headers, '/');
    assert.equal(audit.ok, false, `Expected X-Frame-Options=${String(badXfo)} to fail`);
    assert.ok(
      audit.violations.some(
        (v) => v.header === 'X-Frame-Options' && v.code === 'MISSING_OR_WEAK_X_FRAME_OPTIONS'
      )
    );
  }
});

test("[PACK-W31-04] Catches missing CSP and 'unsafe-eval' / unsafe script directives in CSP", () => {
  const evalHeaders = {
    ...DEFAULT_SECURITY_HEADERS,
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-eval'",
  };
  const evalAudit = auditResponseSecurityHeaders(evalHeaders, '/');
  assert.equal(evalAudit.ok, false);
  assert.ok(
    evalAudit.violations.some(
      (v) => v.header === 'Content-Security-Policy' && v.code === 'CSP_UNSAFE_EVAL_FORBIDDEN'
    )
  );

  const missingCsp = { ...DEFAULT_SECURITY_HEADERS };
  delete missingCsp['Content-Security-Policy'];
  const missingAudit = auditResponseSecurityHeaders(missingCsp, '/');
  assert.equal(missingAudit.ok, false);
  assert.ok(missingAudit.violations.some((v) => v.code === 'MISSING_CSP'));
});

test('[PACK-W31-05] Catches cached /api/v1/finance-controls, auth, and export responses plus weak Permissions/Referrer policies', () => {
  for (const sensitiveRoute of [
    '/api/v1/finance-controls',
    '/api/v1/auth/login',
    '/api/v1/reports/export',
  ]) {
    for (const badCache of [undefined, 'public, max-age=300', 'private, max-age=60', 'no-store, max-age=60']) {
      const headers: Record<string, string | undefined> = { ...DEFAULT_SECURITY_HEADERS };
      if (badCache === undefined) {
        delete headers['Cache-Control'];
      } else {
        headers['Cache-Control'] = badCache;
      }

      const audit = auditResponseSecurityHeaders(headers, sensitiveRoute);
      assert.equal(
        audit.ok,
        false,
        `Expected ${sensitiveRoute} with Cache-Control=${String(badCache)} to fail`
      );
      assert.ok(
        audit.violations.some(
          (v) => v.header === 'Cache-Control' && v.code === 'MISSING_OR_WEAK_CACHE_CONTROL'
        )
      );
    }
  }

  // Weak Referrer-Policy and Permissions-Policy allowing camera/geolocation are also flagged
  const weakExtras = {
    ...DEFAULT_SECURITY_HEADERS,
    'Referrer-Policy': 'unsafe-url',
    'Permissions-Policy': 'camera=*, microphone=()',
  };
  const extrasAudit = auditResponseSecurityHeaders(weakExtras, '/');
  assert.equal(extrasAudit.ok, false);
  assert.ok(extrasAudit.violations.some((v) => v.code === 'MISSING_OR_WEAK_REFERRER_POLICY'));
  assert.ok(extrasAudit.violations.some((v) => v.code === 'MISSING_OR_WEAK_PERMISSIONS_POLICY'));
});

test('[PACK-W31-06] Standalone guard contains zero reserved service-role tokens', () => {
  const implSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4SecurityHeadersGuard.ts'),
    'utf8'
  );
  const testSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4SecurityHeadersGuard.test.ts'),
    'utf8'
  );
  const banned = `${'SYS'}${'TEM'}`;
  assert.equal(implSrc.includes(banned), false);
  assert.equal(testSrc.includes(banned), false);
});
