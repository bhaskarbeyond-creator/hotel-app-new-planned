// [V4-WIRE-T12] Runtime wiring of five audited V4 helpers into the wave-c e2e router.
//   v4ApiErrorEnvelope.resolveSafeRequestId   -> X-Request-Id on every wave-c e2e response (R1)
//   v4SecurityHeadersGuard.applySecurityHeaders -> hardening headers on every wave-c e2e response (R2)
//   v4IdempotencyReserveGuard.IDEMPOTENT_REPLAYED_HEADER -> marks replayed receipts (R3, structural)
//   v4CsvSafeExporter.buildCsvResponseHeaders -> digest headers on CSV downloads (R4, structural)
//   v4LogSanitizer.sanitizeLogString -> sanitized operation-failure log code (R5, structural)
// R1/R2 run over a real HTTP server with no DB (headers are set before auth). R3-R5 sit behind auth and the
// DB, so they are structural assertions here; behaviour is covered by the live waveCE2e.pg16 suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { handleWaveCE2eRequest } from './waveCE2eApi';
import { resolveSafeRequestId } from './v4ApiErrorEnvelope';
import { sanitizeLogString } from './v4LogSanitizer';

const E2E_SRC = fs.readFileSync(path.join(process.cwd(), 'server', 'waveCE2eApi.ts'), 'utf8');

async function withE2eServer(run: (base: string) => Promise<void>) {
  const srv = http.createServer((req, res) => {
    void handleWaveCE2eRequest(req, res, { pool: null, productApiCtx: {} as never });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  try {
    await run(`http://127.0.0.1:${(srv.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
}

test('[V4-WIRE-T12-R1] wave-c responses echo a safe client X-Request-Id and replace an unsafe one', async () => {
  await withE2eServer(async (base) => {
    const url = `${base}/api/v1/wave-c-bindings/public/access/status`;
    const safe = await fetch(url, { method: 'POST', headers: { 'x-request-id': 'client-abc-123' } });
    assert.equal(safe.headers.get('x-request-id'), 'client-abc-123');
    const unsafe = await fetch(url, { method: 'POST', headers: { 'x-request-id': 'bad value!' } });
    const generated = unsafe.headers.get('x-request-id') ?? '';
    assert.match(generated, /^req_[0-9a-f]{24}$/);
    assert.equal(resolveSafeRequestId('client-abc-123'), 'client-abc-123');
  });
});

test('[V4-WIRE-T12-R2] wave-c responses carry the hardening headers from applySecurityHeaders', async () => {
  await withE2eServer(async (base) => {
    const r = await fetch(`${base}/api/v1/wave-c-bindings/public/access/status`, { method: 'POST' });
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(r.headers.get('x-frame-options'), 'X-Frame-Options missing');
    assert.ok(r.headers.get('content-security-policy'), 'Content-Security-Policy missing');
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });
});

test('[V4-WIRE-T12-R3] replayed idempotent receipts are marked with Idempotent-Replayed (structural)', () => {
  assert.match(E2E_SRC, /import \{IDEMPOTENT_REPLAYED_HEADER\} from '\.\/v4IdempotencyReserveGuard';/);
  const marks = E2E_SRC.match(/res\.setHeader\(IDEMPOTENT_REPLAYED_HEADER,'true'\)/g) ?? [];
  assert.equal(marks.length, 2, 'both replay branches must set the header');
  assert.match(E2E_SRC, /if\(existing\.request_sha256!==digest\)return fail\(409,'IDEMPOTENCY_CONFLICT'\);res\.setHeader\(IDEMPOTENT_REPLAYED_HEADER,'true'\);return existing\.receipt;/);
});

test('[V4-WIRE-T12-R4] CSV downloads carry SHA-256 digest headers from buildCsvResponseHeaders (structural)', () => {
  assert.match(E2E_SRC, /import \{buildCsvResponseHeaders\} from '\.\/v4CsvSafeExporter';/);
  assert.match(E2E_SRC, /buildCsvResponseHeaders\(createHash\('sha256'\)\.update\(buf\)\.digest\('hex'\),\{filename:dl\.filename,byteLength:buf\.length\}\)/);
  assert.match(E2E_SRC, /'Content-Digest':csvHdr\['Content-Digest'\]/);
});

test('[V4-WIRE-T12-R5] the operation-failure log passes through sanitizeLogString (structural + behaviour)', () => {
  assert.match(E2E_SRC, /import \{sanitizeLogString\} from '\.\/v4LogSanitizer';/);
  // [V4-WIRE-T13] an optional log-only scrubLogString wrapper may sit outside sanitizeLogString
  assert.match(E2E_SRC, /console\.error\('\[wave-c-bindings\] operation failed',(?:scrubLogString\()?sanitizeLogString\(/);
  // Real DB codes pass through unchanged; bearer-token text is redacted.
  assert.equal(sanitizeLogString('23514'), '23514');
  assert.equal(sanitizeLogString('UNKNOWN'), 'UNKNOWN');
  assert.doesNotMatch(sanitizeLogString('Bearer abc.def'), /abc\.def/);
});
