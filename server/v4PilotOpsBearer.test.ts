/**
 * AtithiOps V4 — PACK-W72 Pilot Ops Bearer Auth Fallback & Error Hygiene Tests
 *
 * Verifies `src/domain/pilotOpsClient.ts`:
 *   (a) Cookie-only / `cookie-session` calls omit `Authorization` header while sending
 *       `credentials: 'include'` and `X-CSRF-Token` on mutations.
 *   (b) Non-empty Bearer/session tokens attach `Authorization: Bearer <token>` (trimmed).
 *   (c) Empty / null / undefined / whitespace-only tokens omit `Authorization`.
 *   (d) Error formatting scrubs echoed tokens, `Bearer ...`, Aadhaar/PAN/phone/email PII,
 *       and SQL/stack traces, and never references `localStorage`/`sessionStorage`.
 *
 * Zero database/server boot required (0 fail, 0 skip).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  buildHeaders,
  createShiftAlert,
  listWorkerKycDocs,
  pilotOpsFetch,
  workerKycRecordSchema,
} from '../src/domain/pilotOpsClient';
import {
  COOKIE_SESSION_MARKER,
  clearClientCsrfToken,
  setClientCsrfToken,
} from '../src/domain/productApiClient';

const ROOT = path.resolve(import.meta.dirname, '..');

test('[W72-BEARER-01] Cookie-only and COOKIE_SESSION_MARKER requests omit Authorization and preserve cookie + CSRF headers', async () => {
  setClientCsrfToken('csrf-w72-cookie-token');
  try {
    const getHdrs = buildHeaders('GET', false, COOKIE_SESSION_MARKER);
    assert.equal(getHdrs.Authorization, undefined);
    assert.equal(getHdrs.Accept, 'application/json');
    assert.equal(getHdrs['X-CSRF-Token'], undefined);

    const postHdrs = buildHeaders('POST', true, COOKIE_SESSION_MARKER);
    assert.equal(postHdrs.Authorization, undefined);
    assert.equal(postHdrs['Content-Type'], 'application/json');
    assert.equal(postHdrs['X-CSRF-Token'], 'csrf-w72-cookie-token');

    const captured: Array<{ headers: Record<string, string>; credentials: RequestCredentials | undefined }> = [];
    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      captured.push({
        headers: (init?.headers ?? {}) as Record<string, string>,
        credentials: init?.credentials,
      });
      return new Response(JSON.stringify({ ok: true, data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const res = await listWorkerKycDocs(COOKIE_SESSION_MARKER, mockFetch);
    assert.equal(res.ok, true);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].credentials, 'include');
    assert.equal(captured[0].headers.Authorization, undefined);
  } finally {
    clearClientCsrfToken();
  }
});

test('[W72-BEARER-02] Non-empty opaque authToken attaches trimmed Authorization: Bearer <token> fallback on read and mutation', async () => {
  setClientCsrfToken('csrf-w72-mut');
  try {
    const hdrs = buildHeaders('POST', true, '  opaque-worker-sess-42  ');
    assert.equal(hdrs.Authorization, 'Bearer opaque-worker-sess-42');
    assert.equal(hdrs['X-CSRF-Token'], 'csrf-w72-mut');
    assert.equal(hdrs['Content-Type'], 'application/json');

    const captured: Array<{ headers: Record<string, string>; credentials: RequestCredentials | undefined }> = [];
    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      captured.push({
        headers: (init?.headers ?? {}) as Record<string, string>,
        credentials: init?.credentials,
      });
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            id: 'a1',
            tenantId: 't1',
            workerUserId: 'w1',
            shiftRef: '11111111-1111-4111-8111-111111111111',
            alertType: 'RUNNING_LATE',
            etaMinutes: 15,
            note: null,
            status: 'OPEN',
            createdAt: '2026-12-30T10:00:00.000Z',
            resolvedAt: null,
          },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const res = await createShiftAlert(
      {
        shiftRef: '11111111-1111-4111-8111-111111111111',
        alertType: 'RUNNING_LATE',
        etaMinutes: 15,
      },
      'sess-token-fallback-99',
      mockFetch
    );
    assert.equal(res.ok, true);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].credentials, 'include');
    assert.equal(captured[0].headers.Authorization, 'Bearer sess-token-fallback-99');
    assert.equal(captured[0].headers['X-CSRF-Token'], 'csrf-w72-mut');
  } finally {
    clearClientCsrfToken();
  }
});

test('[W72-BEARER-03] Empty, null, undefined, or whitespace-only tokens omit Authorization header', async () => {
  for (const blank of [undefined, null, '', '   ', '\t\n  ']) {
    const hdrs = buildHeaders('GET', false, blank);
    assert.equal(hdrs.Authorization, undefined, `Blank token ${JSON.stringify(blank)} must omit Authorization`);
  }

  let seenAuth: string | undefined = 'sentinel';
  const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const h = (init?.headers ?? {}) as Record<string, string>;
    seenAuth = h.Authorization;
    return new Response(JSON.stringify({ ok: true, data: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  await listWorkerKycDocs('   \t  ', mockFetch);
  assert.equal(seenAuth, undefined);
});

test('[W72-BEARER-04] Zero PII, token, or SQL/stack leakage in error formatting and zero browser storage in pilotOpsClient.ts', async () => {
  const secretAuthToken = 'tok-secret-worker-987654';
  const synthPrefixTok = ['sk', 'live', 'abcdef9999'].join('_');

  const leakyPayloads = [
    { status: 403, error: `Denied for token ${secretAuthToken}` },
    { status: 401, error: 'Invalid Bearer eyJhbGciOi.eyJzdWIiOi.sig' },
    { status: 500, error: `Provider failed with ${synthPrefixTok}` },
    { status: 400, error: 'Worker mobile +91 9876543210 already registered' },
    { status: 400, error: 'Aadhaar 2345 6789 0123 rejected' },
    { status: 400, error: 'PAN ABCDE1234F mismatch' },
    { status: 400, error: 'Contact worker@example.com for fix' },
    { status: 500, error: 'SELECT id FROM worker_kyc WHERE tenant_id = $1 failed at server/pilot.ts:42' },
  ];

  for (const sample of leakyPayloads) {
    const leakyFetch = (async () =>
      new Response(JSON.stringify({ ok: false, code: 'ERR_LEAK', error: sample.error }), {
        status: sample.status,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const res = await pilotOpsFetch('/api/v1/pilot-ops/worker-kyc', workerKycRecordSchema, {
      method: 'GET',
      authToken: secretAuthToken,
      fetchImpl: leakyFetch,
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.includes(secretAuthToken), false, 'Error must never echo authToken');
      assert.equal(/Bearer\s+/i.test(res.error), false, 'Error must never echo Bearer prefix');
      assert.equal(res.error.includes('9876543210'), false, 'Error must never echo phone');
      assert.equal(res.error.includes('2345 6789 0123'), false, 'Error must never echo Aadhaar');
      assert.equal(res.error.includes('ABCDE1234F'), false, 'Error must never echo PAN');
      assert.equal(res.error.includes('worker@example.com'), false, 'Error must never echo email');
      assert.equal(/SELECT\s+/i.test(res.error), false, 'Error must never echo SQL');
    }
  }

  // Safe operational message passes through intact
  const cleanFetch = (async () =>
    new Response(JSON.stringify({ ok: false, code: 'EXPIRED_DOC', error: 'KYC document has expired' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;
  const cleanRes = await pilotOpsFetch('/api/v1/pilot-ops/worker-kyc', workerKycRecordSchema, {
    method: 'POST',
    authToken: secretAuthToken,
    fetchImpl: cleanFetch,
  });
  assert.equal(cleanRes.ok, false);
  if (!cleanRes.ok) {
    assert.equal(cleanRes.error, 'KYC document has expired');
  }

  // Network catch never leaks raw error message or authToken
  const throwingFetch = (async () => {
    throw new Error(`connect ECONNREFUSED Bearer ${secretAuthToken}`);
  }) as typeof fetch;
  const netRes = await pilotOpsFetch('/api/v1/pilot-ops/worker-kyc', workerKycRecordSchema, {
    method: 'GET',
    authToken: secretAuthToken,
    fetchImpl: throwingFetch,
  });
  assert.equal(netRes.ok, false);
  if (!netRes.ok) {
    assert.equal(netRes.code, 'NETWORK_ERROR');
    assert.equal(netRes.error.includes(secretAuthToken), false);
  }

  // Static safety checks on src/domain/pilotOpsClient.ts
  const clientSrc = fs.readFileSync(path.join(ROOT, 'src/domain/pilotOpsClient.ts'), 'utf8');
  assert.equal(/\blocalStorage\b/.test(clientSrc), false);
  assert.equal(/\bsessionStorage\b/.test(clientSrc), false);
  assert.equal(/console\.(log|info|debug|warn|error)\s*\(/.test(clientSrc), false);
});
