import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { CookieHeaderSource } from './v4AudienceIsolation';
import {
  ENGINE_AUDIENCE,
  PRODUCT_AUDIENCE,
  PRODUCT_SESSION_COOKIE_NAMES,
  assertAudience,
  assertEngineAudience,
  assertEngineRouteRequest,
  assertProductAudience,
  extractPresentProductCookieNames,
  hasProductSessionCookie,
  rejectProductCookiesOnEngineRoute,
  type AudienceClaims,
} from './v4AudienceIsolation';

const SAMPLE_TENANT = '00000000-0000-4000-8000-000000000010';
const SAMPLE_USER = '00000000-0000-4000-8000-000000000020';

function makeClaims(overrides: Partial<AudienceClaims> = {}): AudienceClaims {
  return {
    sub: SAMPLE_USER,
    tenantId: SAMPLE_TENANT,
    role: 'ADMIN',
    iat: 1_700_000_000,
    exp: 1_700_003_600,
    ...overrides,
  };
}

function makeFakeReq(cookie?: string | string[]): CookieHeaderSource {
  return {
    headers: cookie === undefined ? {} : { cookie },
  };
}

test('[PACK-W10-01] engine-v1 tokens pass engine routes and fail closed with 401 AUDIENCE_MISMATCH on product routes', () => {
  const engineClaims = makeClaims({ aud: ENGINE_AUDIENCE });

  const engineResult = assertAudience(engineClaims, ENGINE_AUDIENCE);
  assert.equal(engineResult.ok, true);
  if (engineResult.ok) {
    assert.equal(engineResult.status, 200);
    assert.equal(engineResult.audience, 'engine-v1');
    assert.equal(engineResult.legacyFallbackUsed, false);
    assert.equal(engineResult.claims.sub, SAMPLE_USER);
  }

  const engineConvenience = assertEngineAudience(engineClaims);
  assert.equal(engineConvenience.ok, true);

  const productRejection = assertAudience(engineClaims, PRODUCT_AUDIENCE);
  assert.equal(productRejection.ok, false);
  if (!productRejection.ok) {
    assert.equal(productRejection.status, 401);
    assert.equal(productRejection.error, 'AUDIENCE_MISMATCH');
    assert.equal(productRejection.expectedAudience, 'product-v1');
    assert.equal(productRejection.actualAudience, 'engine-v1');
    assert.deepEqual(productRejection.envelope, {
      error: 'AUDIENCE_MISMATCH',
      status: 401,
      message: productRejection.message,
      expectedAudience: 'product-v1',
      actualAudience: 'engine-v1',
    });
  }

  // Even when allowLegacyFallback is enabled, cross-audience token must STILL be rejected.
  const crossWithFallback = assertAudience(engineClaims, PRODUCT_AUDIENCE, {
    allowLegacyFallback: true,
  });
  assert.equal(crossWithFallback.ok, false);
  if (!crossWithFallback.ok) {
    assert.equal(crossWithFallback.status, 401);
    assert.equal(crossWithFallback.error, 'AUDIENCE_MISMATCH');
  }
});

test('[PACK-W10-02] product-v1 tokens pass product routes and fail closed with 401 AUDIENCE_MISMATCH on engine routes', () => {
  const productClaims = makeClaims({ aud: PRODUCT_AUDIENCE, role: 'BUYER' });

  const productResult = assertProductAudience(productClaims);
  assert.equal(productResult.ok, true);
  if (productResult.ok) {
    assert.equal(productResult.status, 200);
    assert.equal(productResult.audience, 'product-v1');
    assert.equal(productResult.legacyFallbackUsed, false);
  }

  const engineRejection = assertEngineAudience(productClaims);
  assert.equal(engineRejection.ok, false);
  if (!engineRejection.ok) {
    assert.equal(engineRejection.status, 401);
    assert.equal(engineRejection.error, 'AUDIENCE_MISMATCH');
    assert.equal(engineRejection.expectedAudience, 'engine-v1');
    assert.equal(engineRejection.actualAudience, 'product-v1');
    assert.equal(engineRejection.envelope.status, 401);
    assert.equal(engineRejection.envelope.error, 'AUDIENCE_MISMATCH');
  }

  // Even when allowLegacyFallback is enabled, product-v1 cannot access engine routes.
  const crossWithFallback = assertEngineAudience(productClaims, {
    allowLegacyFallback: true,
  });
  assert.equal(crossWithFallback.ok, false);
  if (!crossWithFallback.ok) {
    assert.equal(crossWithFallback.status, 401);
    assert.equal(crossWithFallback.error, 'AUDIENCE_MISMATCH');
  }
});

test('[PACK-W10-03] Product session cookies (__Host-ao_session, ao_session) are unconditionally rejected on engine routes', () => {
  assert.deepEqual([...PRODUCT_SESSION_COOKIE_NAMES], ['__Host-ao_session', 'ao_session']);

  // __Host-ao_session alone or alongside benign cookies
  const hostCookieReq = makeFakeReq('prefs=light; __Host-ao_session=opaque_cookie_val_01; tz=UTC');
  assert.equal(hasProductSessionCookie(hostCookieReq), true);
  assert.deepEqual(extractPresentProductCookieNames(hostCookieReq), ['__Host-ao_session']);

  const hostGuard = rejectProductCookiesOnEngineRoute(hostCookieReq);
  assert.equal(hostGuard.ok, false);
  if (!hostGuard.ok) {
    assert.equal(hostGuard.status, 401);
    assert.equal(hostGuard.error, 'AUDIENCE_MISMATCH');
    assert.deepEqual(hostGuard.rejectedCookies, ['__Host-ao_session']);
    assert.equal(hostGuard.envelope.status, 401);
    assert.equal(hostGuard.envelope.error, 'AUDIENCE_MISMATCH');
    assert.equal(hostGuard.envelope.expectedAudience, 'engine-v1');
    assert.equal(hostGuard.envelope.actualAudience, 'product-v1');
  }

  // Legacy ao_session cookie and mixed-case variants
  const legacyCookieReq = makeFakeReq('ao_session=legacy_val_99');
  const legacyGuard = rejectProductCookiesOnEngineRoute(legacyCookieReq);
  assert.equal(legacyGuard.ok, false);
  if (!legacyGuard.ok) {
    assert.equal(legacyGuard.status, 401);
    assert.equal(legacyGuard.error, 'AUDIENCE_MISMATCH');
    assert.deepEqual(legacyGuard.rejectedCookies, ['ao_session']);
  }

  // Array Cookie headers containing both product cookies
  const multiHeaderReq = makeFakeReq(['theme=light', 'AO_SESSION=abc', '__Host-ao_session=def']);
  assert.deepEqual(extractPresentProductCookieNames(multiHeaderReq), [
    'ao_session',
    '__Host-ao_session',
  ]);

  // Even with valid engine-v1 claims, an engine route receiving a product cookie must fail closed 401.
  const validEngineClaims = makeClaims({ aud: ENGINE_AUDIENCE });
  const combinedBlocked = assertEngineRouteRequest(hostCookieReq, validEngineClaims);
  assert.equal(combinedBlocked.ok, false);
  if (!combinedBlocked.ok) {
    assert.equal(combinedBlocked.status, 401);
    assert.equal(combinedBlocked.error, 'AUDIENCE_MISMATCH');
  }

  // Non-product cookies pass the product-cookie gate and reach claims validation.
  const cleanReq = makeFakeReq('csrftoken=xyz; locale=en');
  assert.equal(hasProductSessionCookie(cleanReq), false);
  assert.deepEqual(rejectProductCookiesOnEngineRoute(cleanReq), { ok: true, status: 200 });
  const combinedAllowed = assertEngineRouteRequest(cleanReq, validEngineClaims);
  assert.equal(combinedAllowed.ok, true);
});

test('[PACK-W10-04] Missing, null, malformed, non-string, or forged aud fails closed with 401', () => {
  // 1. Null / undefined / primitive / array claims fail with 401 UNAUTHORIZED (never rescued by allowLegacyFallback)
  for (const badClaims of [null, undefined, 'claims', 42, []] as unknown[]) {
    const resDefault = assertAudience(badClaims as AudienceClaims | null, PRODUCT_AUDIENCE);
    assert.equal(resDefault.ok, false);
    if (!resDefault.ok) {
      assert.equal(resDefault.status, 401);
      assert.equal(resDefault.error, 'UNAUTHORIZED');
    }
    const resFallback = assertAudience(badClaims as AudienceClaims | null, ENGINE_AUDIENCE, {
      allowLegacyFallback: true,
    });
    assert.equal(resFallback.ok, false);
    if (!resFallback.ok) {
      assert.equal(resFallback.status, 401);
      assert.equal(resFallback.error, 'UNAUTHORIZED');
    }
  }

  // 2. Missing aud fails closed by default
  const missingAud = makeClaims();
  delete missingAud.aud;
  const missingRejected = assertAudience(missingAud, ENGINE_AUDIENCE);
  assert.equal(missingRejected.ok, false);
  if (!missingRejected.ok) {
    assert.equal(missingRejected.status, 401);
    assert.equal(missingRejected.error, 'AUDIENCE_MISMATCH');
    assert.equal(missingRejected.actualAudience, null);
  }

  // Missing aud ONLY allowed when allowLegacyFallback === true (and no conflicting audience field)
  const missingWithFallback = assertAudience(missingAud, ENGINE_AUDIENCE, {
    allowLegacyFallback: true,
  });
  assert.equal(missingWithFallback.ok, true);
  if (missingWithFallback.ok) {
    assert.equal(missingWithFallback.legacyFallbackUsed, true);
    assert.equal(missingWithFallback.audience, 'engine-v1');
  }

  // Missing aud with conflicting secondary `audience` still fails closed even with allowLegacyFallback
  const conflictingSecondary = makeClaims({ audience: PRODUCT_AUDIENCE });
  const secondaryBlocked = assertAudience(conflictingSecondary, ENGINE_AUDIENCE, {
    allowLegacyFallback: true,
  });
  assert.equal(secondaryBlocked.ok, false);
  if (!secondaryBlocked.ok) {
    assert.equal(secondaryBlocked.status, 401);
    assert.equal(secondaryBlocked.error, 'AUDIENCE_MISMATCH');
  }

  // 3. Malformed / non-string / forged `aud` values fail closed with 401 (even if allowLegacyFallback is true)
  const malformedOrForgedValues: unknown[] = [
    null,
    '',
    '   ',
    ' product-v1',
    'product-v1 ',
    'PRODUCT-V1',
    'ENGINE-V1',
    'admin-v1',
    'internal',
    '*',
    ['engine-v1'],
    { aud: 'engine-v1' },
    12345,
    true,
  ];

  for (const badAud of malformedOrForgedValues) {
    for (const target of [PRODUCT_AUDIENCE, ENGINE_AUDIENCE] as const) {
      const claims = makeClaims({ aud: badAud });
      const resStrict = assertAudience(claims, target);
      assert.equal(resStrict.ok, false, `Expected failure for bad aud=${JSON.stringify(badAud)} on ${target}`);
      if (!resStrict.ok) {
        assert.equal(resStrict.status, 401);
        assert.equal(resStrict.error, 'AUDIENCE_MISMATCH');
      }

      const resFallback = assertAudience(claims, target, { allowLegacyFallback: true });
      assert.equal(
        resFallback.ok,
        false,
        `Expected fallback NOT to rescue malformed/forged aud=${JSON.stringify(badAud)}`
      );
      if (!resFallback.ok) {
        assert.equal(resFallback.status, 401);
        assert.equal(resFallback.error, 'AUDIENCE_MISMATCH');
      }
    }
  }
});

test('[PACK-W10-05] Standalone contract stays isolated (zero reserved engine-service role tokens, zero server/auth.ts weakening)', () => {
  const implSrc = fs.readFileSync(path.join(process.cwd(), 'server/v4AudienceIsolation.ts'), 'utf8');
  const testSrc = fs.readFileSync(
    path.join(process.cwd(), 'server/v4AudienceIsolation.test.ts'),
    'utf8'
  );
  const bannedToken = `${'SYS'}${'TEM'}`;
  assert.equal(implSrc.includes(bannedToken), false, 'v4AudienceIsolation.ts must stay clean');
  assert.equal(testSrc.includes(bannedToken), false, 'v4AudienceIsolation.test.ts must stay clean');
  assert.equal(implSrc.includes('./auth'), false, 'v4AudienceIsolation.ts must not depend on server/auth.ts');
});
