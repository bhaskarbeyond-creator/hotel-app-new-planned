/**
 * AtithiOps V4 — Live `createAtithiOpsServer()` Runtime Guard Wiring Regression Tests
 *
 * Proves that `applyV4RuntimeGuards` is wired into `server/index.ts` per
 * `docs/GUARD_WIRING_INTEGRATION_GUIDE.md` and that on the LIVE server:
 *   - Security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
 *     zero `X-Powered-By`, valid `X-Request-Id`) are present on every response.
 *   - `X-Request-Id` is always a server-generated UUID (H-09: inbound header never trusted).
 *   - BiDi / null-byte / `__proto__` / `constructor` request blocking fails closed.
 *   - Valid Indic UTF-8 and OPTIONS preflight pass through the guard untouched.
 *   - Guard rejections return the strict `{ ok: false, error, requestId }` envelope.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';

const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9._:-]{8,128}$/;

async function withLiveServer(
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = createAtithiOpsServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('[GUARD-WIRING-01] Live server: health endpoint carries all baseline security headers and zero X-Powered-By', async () => {
  await withLiveServer(async (base) => {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-powered-by'), null, 'X-Powered-By must be absent');
    const reqId = res.headers.get('x-request-id');
    assert.ok(reqId, 'X-Request-Id must be present');
    assert.match(reqId, SAFE_REQUEST_ID_RE);
  });
});

test('[GUARD-WIRING-02] Live server: client X-Request-Id is never echoed; every response carries a server-generated UUID', async () => {
  await withLiveServer(async (base) => {
    const safeId = 'req-abcdef-123456';
    const echoed = await fetch(`${base}/api/health`, {
      headers: { 'x-request-id': safeId },
    });
    assert.equal(echoed.status, 200);
    // H-09: the response header must be a fresh server-generated UUID, never the client value.
    const generated = echoed.headers.get('x-request-id');
    assert.notEqual(generated, safeId, 'client request id must never be echoed');
    assert.match(generated ?? '', SAFE_REQUEST_ID_RE);

    // A sendable-but-unsafe request id (legal header chars, fails the guard's safe
    // regex) must be replaced with a fresh UUID instead of being echoed.
    const unsafeRes = await fetch(`${base}/api/health`, {
      headers: { 'x-request-id': 'bad value!' },
    });
    assert.equal(unsafeRes.status, 200);
    const replaced = unsafeRes.headers.get('x-request-id');
    assert.ok(replaced, 'unsafe request id must be replaced');
    assert.notEqual(replaced, 'bad value!');
    assert.match(replaced, SAFE_REQUEST_ID_RE);

    // CRLF injection is rejected at Node's HTTP parser level before the guard runs
    // (defense in depth): the raw response must be a 400 and never echo the payload.
    const target = new URL(`${base}/api/health`);
    const crlfStatus = await new Promise<number>((resolve, reject) => {
      const socket = net.connect(Number(target.port), target.hostname, () => {
        socket.write(
          `GET ${target.pathname} HTTP/1.1\r\nHost: ${target.host}\r\nX-Request-Id: bad\r\nvalue\r\nConnection: close\r\n\r\n`,
        );
      });
      let status = 0;
      socket.on('data', (chunk: Buffer) => {
        const head = chunk.toString('utf8').split('\r\n')[0];
        const m = /^HTTP\/1\.\d\s+(\d{3})/.exec(head);
        if (m) status = Number(m[1]);
      });
      socket.on('end', () => resolve(status));
      socket.on('error', reject);
    });
    assert.equal(crlfStatus, 400, 'CRLF header injection must be rejected by the HTTP parser');
  });
});

test('[GUARD-WIRING-03] Live server: BiDi override control chars in the URL are rejected fail-closed', async () => {
  await withLiveServer(async (base) => {
    const res = await fetch(`${base}/api/health%E2%80%AE`);
    assert.equal(res.status, 400);
    const body = (await res.json()) as { ok: boolean; error: string; requestId: string };
    assert.equal(body.ok, false);
    assert.equal(body.error, 'BIDI_CONTROL_REJECTED');
    assert.match(body.requestId, SAFE_REQUEST_ID_RE);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
  });
});

test('[GUARD-WIRING-04] Live server: null bytes in the URL are rejected fail-closed', async () => {
  await withLiveServer(async (base) => {
    const res = await fetch(`${base}/api/health%00.evil`);
    assert.equal(res.status, 400);
    const body = (await res.json()) as { ok: boolean; error: string };
    assert.equal(body.ok, false);
    assert.equal(body.error, 'NULL_BYTE_REJECTED');
  });
});

test('[GUARD-WIRING-05] Live server: __proto__ / constructor / prototype query keys are rejected fail-closed', async () => {
  await withLiveServer(async (base) => {
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      const res = await fetch(`${base}/api/health?${key}=polluted`);
      assert.equal(res.status, 400, `${key} must be rejected`);
      const body = (await res.json()) as { ok: boolean; error: string };
      assert.equal(body.ok, false);
      assert.equal(body.error, 'PROTOTYPE_POLLUTION_REJECTED');
    }
  });
});

test('[GUARD-WIRING-06] Live server: valid Indic UTF-8 query parameters pass the guard untouched', async () => {
  await withLiveServer(async (base) => {
    // Telugu query text must NOT be rejected by the guard (no 400 guard envelope).
    const res = await fetch(
      `${base}/api/health?q=%E0%B0%AE%E0%B0%AE%E0%B0%AF%E0%B0%B0%E0%B0%82`,
    );
    // Either the health route handles it (200) or the router 404s it — but the guard
    // must never reject valid Indic UTF-8 with a guard error code.
    assert.notEqual(res.status, 400);
    if (res.status === 400) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      assert.notEqual(body?.error, 'BIDI_CONTROL_REJECTED');
      assert.notEqual(body?.error, 'NULL_BYTE_REJECTED');
      assert.notEqual(body?.error, 'PROTOTYPE_POLLUTION_REJECTED');
    }
  });
});

test('[GUARD-WIRING-07] Live server: CORS OPTIONS preflight passes through the guard (not guard-rejected)', async () => {
  await withLiveServer(async (base) => {
    const res = await fetch(`${base}/api/health`, { method: 'OPTIONS' });
    // The guard must not reject preflight: no 400 guard envelope, baseline headers
    // still applied, X-Request-Id still present.
    assert.notEqual(res.status, 400);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.ok(res.headers.get('x-request-id'));
  });
});

test('[GUARD-WIRING-08] Live server: oversized URL is rejected with 414 URI_TOO_LONG', async () => {
  await withLiveServer(async (base) => {
    const oversized = `/api/health?pad=${'a'.repeat(9_000)}`;
    const res = await fetch(`${base}${oversized}`);
    assert.equal(res.status, 414);
    const body = (await res.json()) as { ok: boolean; error: string };
    assert.equal(body.ok, false);
    assert.equal(body.error, 'URI_TOO_LONG');
  });
});

test('[GUARD-WIRING-09] Live server: guard rejections never leak raw request data in the error envelope', async () => {
  await withLiveServer(async (base) => {
    const marker = 'SECRET_MARKER_XYZ';
    const res = await fetch(`${base}/api/health?__proto__=${marker}`);
    assert.equal(res.status, 400);
    const text = await res.text();
    assert.equal(text.includes(marker), false, 'rejection envelope leaked raw request data');
    const body = JSON.parse(text) as { ok: boolean; error: string };
    assert.equal(body.ok, false);
    assert.match(body.error, /^[A-Z][A-Z0-9_]{1,63}$/);
  });
});

test('[GUARD-WIRING-10] Live server: oversized-body 413 rejection closes the connection (no keep-alive wedge)', async () => {
  await withLiveServer(async (base) => {
    const res = await fetch(`${base}/api/qr/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'x'.repeat(1024 * 1024 + 512),
    });
    assert.equal(res.status, 413);
    assert.equal(res.headers.get('connection')?.toLowerCase(), 'close');
    const body = (await res.json()) as { ok: boolean; error: string };
    assert.equal(body.ok, false);
    assert.equal(body.error, 'PAYLOAD_TOO_LARGE');
  });
});

test('[GUARD-WIRING-11] Live server: server remains functional after guard wiring (health + 404 route intact)', async () => {
  await withLiveServer(async (base) => {
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    const missing = await fetch(`${base}/api/definitely-not-a-route`);
    // Router-level 404 is fine; guard must not have pre-empted it with a guard error.
    assert.notEqual(missing.status, 400);
    assert.equal(missing.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(missing.headers.get('x-frame-options'), 'DENY');
  });
});
