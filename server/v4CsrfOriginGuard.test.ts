import test from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  createCsrfOriginMiddleware,
  generateCsrfToken,
  normalizeExactOrigin,
  parseExactOriginAllowlist,
  timingSafeCsrfTokenEqual,
  verifyCsrfAndOrigin,
  type CsrfOriginGuardRequest,
} from './v4CsrfOriginGuard';

const ALLOWED_ORIGINS = ['https://app.atithiops.com', 'https://admin.atithiops.com'];
const VALID_ORIGIN = 'https://app.atithiops.com';

function makeValidHeaders(token: string, origin = VALID_ORIGIN): Record<string, string> {
  return {
    origin,
    'sec-fetch-site': 'same-origin',
    cookie: `__Host-ao_session=sess-opaque; atithi_csrf=${token}`,
    'x-csrf-token': token,
  };
}

test('01. Permits valid same-origin POST, PUT, PATCH, and DELETE mutations with matching double-submit CSRF tokens', () => {
  const token = generateCsrfToken();
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) {
    const res = verifyCsrfAndOrigin(
      {
        method,
        headers: makeValidHeaders(token, VALID_ORIGIN),
      },
      { allowedOrigins: ALLOWED_ORIGINS }
    );
    assert.equal(res.ok, true, `${method} with valid origin and double-submit token must pass`);
    if (res.ok) {
      assert.equal(res.bypassed, false);
      assert.equal(res.origin, VALID_ORIGIN);
    }
  }
});

test('02. Bypasses CSRF/Origin check ONLY for GET, HEAD, and OPTIONS safe methods', () => {
  for (const safeMethod of ['GET', 'HEAD', 'OPTIONS', 'get']) {
    const res = verifyCsrfAndOrigin(
      {
        method: safeMethod,
        headers: {},
      },
      { allowedOrigins: ALLOWED_ORIGINS }
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.bypassed, true);
    }
  }

  // Non-standard / unsafe methods like TRACE or CONNECT MUST NOT bypass
  for (const unsafeMethod of ['TRACE', 'CONNECT', 'CUSTOM']) {
    const res = verifyCsrfAndOrigin(
      {
        method: unsafeMethod,
        headers: {},
      },
      { allowedOrigins: ALLOWED_ORIGINS }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 403);
      assert.equal(res.code, 'ORIGIN_FORBIDDEN');
    }
  }
});

test('03. Rejects missing Origin, null Origin, and malformed Origins with 403 ORIGIN_FORBIDDEN', () => {
  const token = generateCsrfToken();

  // Missing Origin header on POST
  const missingOrigin = verifyCsrfAndOrigin(
    {
      method: 'POST',
      headers: {
        'sec-fetch-site': 'same-origin',
        cookie: `atithi_csrf=${token}`,
        'x-csrf-token': token,
      },
    },
    { allowedOrigins: ALLOWED_ORIGINS }
  );
  assert.equal(missingOrigin.ok, false);
  if (!missingOrigin.ok) {
    assert.equal(missingOrigin.status, 403);
    assert.equal(missingOrigin.code, 'ORIGIN_FORBIDDEN');
  }

  // Explicit "null" Origin (sandboxed iframe / privacy redirect)
  for (const nullVal of ['null', 'NULL', ' null ']) {
    const nullRes = verifyCsrfAndOrigin(
      {
        method: 'POST',
        headers: {
          ...makeValidHeaders(token),
          origin: nullVal,
        },
      },
      { allowedOrigins: ALLOWED_ORIGINS }
    );
    assert.equal(nullRes.ok, false);
    if (!nullRes.ok) {
      assert.equal(nullRes.status, 403);
      assert.equal(nullRes.code, 'ORIGIN_FORBIDDEN');
    }
  }

  // Malformed, non-HTTP(S), userinfo, or path-containing Origins rejected
  for (const badOrigin of [
    'file://app.atithiops.com',
    'javascript:alert(1)',
    'https://user:pass@app.atithiops.com',
    'https://app.atithiops.com/',
    'https://app.atithiops.com/login',
    'not-a-url',
  ]) {
    const badRes = verifyCsrfAndOrigin(
      {
        method: 'POST',
        headers: {
          ...makeValidHeaders(token),
          origin: badOrigin,
        },
      },
      { allowedOrigins: ALLOWED_ORIGINS }
    );
    assert.equal(badRes.ok, false, `Bad origin "${badOrigin}" must be rejected`);
    if (!badRes.ok) {
      assert.equal(badRes.status, 403);
      assert.equal(badRes.code, 'ORIGIN_FORBIDDEN');
    }
  }
});

test('04. Rejects spoofed domain/subdomain lookalikes (evil-atithiops.com, app.atithiops.com.evil.com, http downgrade, wrong port)', () => {
  const token = generateCsrfToken();

  const spoofedOrigins = [
    'https://evil-atithiops.com',
    'https://app.evil-atithiops.com',
    'https://evil.app.atithiops.com',
    'https://app.atithiops.com.evil.com',
    'https://atithiops.com',
    'http://app.atithiops.com',
    'https://app.atithiops.com:8443',
  ];

  for (const spoofed of spoofedOrigins) {
    const res = verifyCsrfAndOrigin(
      {
        method: 'DELETE',
        headers: makeValidHeaders(token, spoofed),
      },
      { allowedOrigins: ALLOWED_ORIGINS }
    );
    assert.equal(res.ok, false, `Spoofed origin "${spoofed}" must be rejected`);
    if (!res.ok) {
      assert.equal(res.status, 403);
      assert.equal(res.code, 'ORIGIN_FORBIDDEN');
    }
  }
});

test('05. Enforces zero wildcard (*) anywhere in Origin allowlist or Origin header', () => {
  const token = generateCsrfToken();

  assert.throws(() => normalizeExactOrigin('*'), /WILDCARD_ORIGIN_FORBIDDEN/);
  assert.throws(() => parseExactOriginAllowlist(['*']), /WILDCARD_ORIGIN_FORBIDDEN/);
  assert.throws(
    () => parseExactOriginAllowlist(['https://*.atithiops.com']),
    /WILDCARD_ORIGIN_FORBIDDEN/
  );
  assert.throws(
    () => createCsrfOriginMiddleware({ allowedOrigins: ['https://app.atithiops.com', '*'] }),
    /WILDCARD_ORIGIN_FORBIDDEN/
  );

  // Calling verifyCsrfAndOrigin directly with wildcard allowlist still fails closed 403
  const resWildcardConfig = verifyCsrfAndOrigin(
    {
      method: 'POST',
      headers: makeValidHeaders(token, VALID_ORIGIN),
    },
    { allowedOrigins: ['*'] }
  );
  assert.equal(resWildcardConfig.ok, false);
  if (!resWildcardConfig.ok) {
    assert.equal(resWildcardConfig.status, 403);
    assert.equal(resWildcardConfig.code, 'ORIGIN_FORBIDDEN');
  }

  // Wildcard in incoming Origin header fails closed
  const resWildcardHeader = verifyCsrfAndOrigin(
    {
      method: 'POST',
      headers: makeValidHeaders(token, '*'),
    },
    { allowedOrigins: ALLOWED_ORIGINS }
  );
  assert.equal(resWildcardHeader.ok, false);
  if (!resWildcardHeader.ok) {
    assert.equal(resWildcardHeader.code, 'ORIGIN_FORBIDDEN');
  }
});

test('06. Enforces Sec-Fetch-Site same-origin check on mutations', () => {
  const token = generateCsrfToken();

  for (const badSite of ['cross-site', 'none', 'unknown-site']) {
    const res = verifyCsrfAndOrigin(
      {
        method: 'PATCH',
        headers: {
          ...makeValidHeaders(token),
          'sec-fetch-site': badSite,
        },
      },
      { allowedOrigins: ALLOWED_ORIGINS }
    );
    assert.equal(res.ok, false, `Sec-Fetch-Site=${badSite} must fail closed`);
    if (!res.ok) {
      assert.equal(res.status, 403);
      assert.equal(res.code, 'ORIGIN_FORBIDDEN');
    }
  }
});

test('07. Enforces constant-time double-submit CSRF token validation with timingSafeEqual and explicit 403 CSRF_REJECTED', () => {
  const token = generateCsrfToken();
  const wrongSameLength = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');

  // Constant-time helper checks (different lengths, empty, unicode, exact match)
  assert.equal(timingSafeCsrfTokenEqual(token, token), true);
  assert.equal(timingSafeCsrfTokenEqual(token, wrongSameLength), false);
  assert.equal(timingSafeCsrfTokenEqual(token, `${token}extra`), false);
  assert.equal(timingSafeCsrfTokenEqual(token, token.slice(0, 8)), false);
  assert.equal(timingSafeCsrfTokenEqual('', ''), false);

  // Mismatched token (same length) -> 403 CSRF_REJECTED
  const mismatchRes = verifyCsrfAndOrigin(
    {
      method: 'POST',
      headers: {
        origin: VALID_ORIGIN,
        'sec-fetch-site': 'same-origin',
        cookie: `atithi_csrf=${token}`,
        'x-csrf-token': wrongSameLength,
      },
    },
    { allowedOrigins: ALLOWED_ORIGINS }
  );
  assert.equal(mismatchRes.ok, false);
  if (!mismatchRes.ok) {
    assert.equal(mismatchRes.status, 403);
    assert.equal(mismatchRes.code, 'CSRF_REJECTED');
  }

  // Mismatched token (different length — must NEVER throw RangeError) -> 403 CSRF_REJECTED
  const diffLenRes = verifyCsrfAndOrigin(
    {
      method: 'POST',
      headers: {
        origin: VALID_ORIGIN,
        cookie: `atithi_csrf=${token}`,
        'x-csrf-token': `${token}-extra-bytes`,
      },
    },
    { allowedOrigins: ALLOWED_ORIGINS }
  );
  assert.equal(diffLenRes.ok, false);
  if (!diffLenRes.ok) {
    assert.equal(diffLenRes.status, 403);
    assert.equal(diffLenRes.code, 'CSRF_REJECTED');
  }

  // Missing CSRF cookie -> 403 CSRF_REJECTED
  const missingCookieRes = verifyCsrfAndOrigin(
    {
      method: 'POST',
      headers: {
        origin: VALID_ORIGIN,
        'x-csrf-token': token,
      },
    },
    { allowedOrigins: ALLOWED_ORIGINS }
  );
  assert.equal(missingCookieRes.ok, false);
  if (!missingCookieRes.ok) {
    assert.equal(missingCookieRes.code, 'CSRF_REJECTED');
  }

  // Missing x-csrf-token header -> 403 CSRF_REJECTED
  const missingHeaderRes = verifyCsrfAndOrigin(
    {
      method: 'POST',
      headers: {
        origin: VALID_ORIGIN,
        cookie: `atithi_csrf=${token}`,
      },
    },
    { allowedOrigins: ALLOWED_ORIGINS }
  );
  assert.equal(missingHeaderRes.ok, false);
  if (!missingHeaderRes.ok) {
    assert.equal(missingHeaderRes.code, 'CSRF_REJECTED');
  }

  // Duplicate CSRF cookie tossing rejected -> 403 CSRF_REJECTED
  const tossedCookieRes = verifyCsrfAndOrigin(
    {
      method: 'POST',
      headers: {
        origin: VALID_ORIGIN,
        cookie: `atithi_csrf=${token}; atithi_csrf=${wrongSameLength}`,
        'x-csrf-token': token,
      },
    },
    { allowedOrigins: ALLOWED_ORIGINS }
  );
  assert.equal(tossedCookieRes.ok, false);
  if (!tossedCookieRes.ok) {
    assert.equal(tossedCookieRes.code, 'CSRF_REJECTED');
  }
});

test('08. Express middleware wrapper returns structured 403 JSON responses and invokes next() only when allowed', () => {
  const middleware = createCsrfOriginMiddleware({ allowedOrigins: ALLOWED_ORIGINS });
  const token = generateCsrfToken();

  const invoke = (reqObj: CsrfOriginGuardRequest) => {
    let nextCalled = false;
    let statusCode = 0;
    let headersWritten: Record<string, string> = {};
    let bodyText = '';

    const resMock = {
      headersSent: false,
      writeHead(code: number, headers: Record<string, string>) {
        statusCode = code;
        headersWritten = headers;
      },
      end(chunk?: string) {
        bodyText = chunk ?? '';
      },
    } as unknown as ServerResponse;

    middleware(reqObj as unknown as IncomingMessage, resMock, () => {
      nextCalled = true;
    });

    return {
      nextCalled,
      statusCode,
      headersWritten,
      body: bodyText ? (JSON.parse(bodyText) as { error: string; message: string }) : null,
    };
  };

  // Denied spoofed origin
  const deniedOrigin = invoke({
    method: 'POST',
    headers: makeValidHeaders(token, 'https://evil-atithiops.com'),
  });
  assert.equal(deniedOrigin.nextCalled, false);
  assert.equal(deniedOrigin.statusCode, 403);
  assert.equal(deniedOrigin.headersWritten['Cache-Control'], 'no-store');
  assert.equal(deniedOrigin.body?.error, 'ORIGIN_FORBIDDEN');

  // Denied bad CSRF token
  const deniedCsrf = invoke({
    method: 'POST',
    headers: {
      ...makeValidHeaders(token),
      'x-csrf-token': generateCsrfToken(),
    },
  });
  assert.equal(deniedCsrf.nextCalled, false);
  assert.equal(deniedCsrf.statusCode, 403);
  assert.equal(deniedCsrf.body?.error, 'CSRF_REJECTED');

  // Allowed valid mutation
  const allowedPost = invoke({
    method: 'POST',
    headers: makeValidHeaders(token),
  });
  assert.equal(allowedPost.nextCalled, true);
  assert.equal(allowedPost.statusCode, 0);
});
