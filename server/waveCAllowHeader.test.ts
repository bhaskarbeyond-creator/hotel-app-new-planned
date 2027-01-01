// [V4-ALLOW-T11] 405 responses on the wave-C core routers advertise supported methods (RFC 9110 s15.5.6).
// Exercised over a real HTTP server so assertions read the wire response, not a mocked ServerResponse.
// No database is needed: every case returns 405 (or an earlier 4xx/5xx) before auth or SQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { handleWaveCE2eRequest } from './waveCE2eApi';
import { handleWaveCClientRead } from './waveCBatch3Api';

const ROOT = process.cwd();
const E2E_SRC = fs.readFileSync(path.join(ROOT, 'server', 'waveCE2eApi.ts'), 'utf8');
const B3_SRC = fs.readFileSync(path.join(ROOT, 'server', 'waveCBatch3Api.ts'), 'utf8');

async function withServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => Promise<unknown>,
  run: (base: string) => Promise<void>,
) {
  const srv = http.createServer((req, res) => {
    void handler(req, res).then(
      (handled) => {
        if (!handled && !res.headersSent) {
          res.writeHead(404);
          res.end();
        }
      },
      () => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      },
    );
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  try {
    await run(`http://127.0.0.1:${(srv.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
}

const e2eCtx = {
  pool: null,
  productApiCtx: {} as never,
};

test('[V4-ALLOW-T11-R1] POST to a GET-only public binding returns 405 with Allow: GET and a safe code', async () => {
  await withServer(
    (req, res) => handleWaveCE2eRequest(req, res, e2eCtx),
    async (base) => {
      const r = await fetch(`${base}/api/v1/wave-c-bindings/public/access/status`, { method: 'POST' });
      assert.equal(r.status, 405);
      assert.equal(r.headers.get('allow'), 'GET');
      const body = (await r.json()) as { ok: boolean; code: string };
      assert.equal(body.ok, false);
      assert.equal(body.code, 'METHOD_NOT_ALLOWED');
    },
  );
});

test('[V4-ALLOW-T11-R2] Allow is emitted only on 405: an unknown binding returns 503 with no Allow header', async () => {
  await withServer(
    (req, res) => handleWaveCE2eRequest(req, res, e2eCtx),
    async (base) => {
      const r = await fetch(`${base}/api/v1/wave-c-bindings/no/such/binding`, { method: 'POST' });
      assert.equal(r.status, 503);
      assert.equal(r.headers.get('allow'), null);
      const body = (await r.json()) as { code: string };
      assert.equal(body.code, 'BINDING_NOT_IMPLEMENTED');
    },
  );
});

test('[V4-ALLOW-T11-R3] POST to the wave-c client status/report read returns 405 with Allow: GET', async () => {
  await withServer(
    (req, res) => handleWaveCClientRead(req, res, null).then(() => true),
    async (base) => {
      const r = await fetch(
        `${base}/api/v1/wave-c-client/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002/status`,
        { method: 'POST' },
      );
      assert.equal(r.status, 405);
      assert.equal(r.headers.get('allow'), 'GET');
      const body = (await r.json()) as { code: string };
      assert.equal(body.code, 'METHOD_NOT_ALLOWED');
    },
  );
});

test('[V4-ALLOW-T11-R4] every 405 in waveCE2eApi goes through methodNotAllowed (Allow cannot be dropped)', () => {
  // Only the helper itself may construct a bare 405 in the wave-c e2e router.
  const bare = E2E_SRC.match(/fail\(405,\s*'METHOD_NOT_ALLOWED'\)/g) ?? [];
  assert.equal(bare.length, 1, `expected exactly one bare fail(405) (inside the helper), found ${bare.length}`);
  assert.match(E2E_SRC, /function methodNotAllowed\(res:ServerResponse,allow:string\):never\{res\.setHeader\('Allow',allow\)/);
});

test('[V4-ALLOW-T11-R5] the batch-3 client read sets Allow before its 405 send', () => {
  assert.match(B3_SRC, /if\(req\.method!=='GET'\)\{res\.setHeader\('Allow','GET'\);return send\(405,/);
});
