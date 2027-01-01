import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  applyV4RuntimeGuards,
  readGuardedJsonBody,
  scrubSensitiveErrorText,
  sendFailClosedServerError,
  type V4RuntimeGuardOptions,
} from './v4RuntimeGuardMiddleware';

async function startTestServer(
  options: V4RuntimeGuardOptions = {},
): Promise<{
  readonly server: http.Server;
  readonly baseUrl: string;
  readonly port: number;
}> {
  const server = http.createServer(async (req, res) => {
    if (!applyV4RuntimeGuards(req, res, options)) {
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': 'https://ops.atithi.in',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'X-Powered-By': 'Should-Be-Stripped',
      });
      res.end();
      return;
    }

    if (req.url?.startsWith('/boom')) {
      const reqId = String(res.getHeader('X-Request-Id') ?? '');
      const diag = sendFailClosedServerError(
        res,
        reqId,
        new Error(
          'SQLSTATE 23505 on SELECT * FROM atithi_v14.users for rajesh@example.com +91 9876543210 PAN ABCDE1234F at /app/applet/server/index.ts:10:2',
        ),
      );
      void diag;
      return;
    }

    if (req.method === 'POST') {
      const parsed = await readGuardedJsonBody(req, res, options);
      if (!parsed.ok) {
        return;
      }
      res.setHeader('X-Powered-By', 'Downstream-Leaker');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Set-Cookie': 'atithi_session=opaque; HttpOnly; SameSite=Lax; Path=/',
      });
      res.end(JSON.stringify({ ok: true, echoed: parsed.value }));
      return;
    }

    const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Powered-By': 'Express',
    });
    res.end(
      JSON.stringify({
        ok: true,
        city: parsedUrl.searchParams.get('city'),
        requestId: res.getHeader('X-Request-Id'),
      }),
    );
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${addr.port}`, port: addr.port };
}

function sendRawHttpWire(port: number, rawPayload: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      socket.write(rawPayload);
      socket.end();
    });
    const chunks: Buffer[] = [];
    socket.on('data', (c) => chunks.push(c));
    socket.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    socket.on('error', reject);
  });
}

test('[RGM-01] valid Indic UTF-8 (en/te/hi/ta/kn) query & JSON payloads pass through cleanly', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const indicPayload = {
      en: 'Taj Banquet Steward Shift',
      te: 'హైదరాబాద్ విందు సేవా షిఫ్ట్',
      hi: 'मुंबई होटल बैंक्वेट शिफ्ट',
      ta: 'சென்னை விருந்து பணி நேரம்',
      kn: 'ಬೆಂಗಳೂರು ಹೋಟೆಲ್ ಸೇವಾ ಪಾಳಿ',
    };

    const postRes = await fetch(`${baseUrl}/api/v1/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(indicPayload),
    });
    assert.equal(postRes.status, 200);
    const json = (await postRes.json()) as { ok: boolean; echoed: typeof indicPayload };
    assert.equal(json.ok, true);
    assert.deepEqual(json.echoed, indicPayload);

    const getRes = await fetch(
      `${baseUrl}/api/v1/search?city=${encodeURIComponent('ಹೈದರಾಬಾದ್-हैदराबाद-சென்னை')}`,
    );
    assert.equal(getRes.status, 200);
    const getJson = (await getRes.json()) as { ok: boolean; city: string };
    assert.equal(getJson.city, 'ಹೈದರಾಬಾದ್-हैदराबाद-சென்னை');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[RGM-02] sets hardened security headers on every response and strips X-Powered-By', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
    assert.equal(res.headers.get('x-powered-by'), null);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[RGM-03] echoes valid X-Request-Id or generates a safe UUID when missing/unsafe', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const validId = 'req-atithi-trace-012345';
    const echoRes = await fetch(`${baseUrl}/api/v1/ping`, {
      headers: { 'X-Request-Id': validId },
    });
    assert.equal(echoRes.headers.get('x-request-id'), validId);

    const badRes = await fetch(`${baseUrl}/api/v1/ping`, {
      headers: { 'X-Request-Id': 'bad id with spaces' },
    });
    const generated = badRes.headers.get('x-request-id') ?? '';
    assert.notEqual(generated, 'bad id with spaces');
    assert.match(generated, /^[0-9a-f-]{36}$/i);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[RGM-04] preserves CORS OPTIONS preflight and Cookie/Set-Cookie semantics without breakage', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const optRes = await fetch(`${baseUrl}/api/v1/bookings`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://ops.atithi.in' },
    });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers.get('access-control-allow-origin'), 'https://ops.atithi.in');
    assert.equal(optRes.headers.get('x-powered-by'), null);
    assert.equal(optRes.headers.get('x-content-type-options'), 'nosniff');

    const postRes = await fetch(`${baseUrl}/api/v1/auth/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: 'atithi_session=valid_opaque_cookie_value_123',
      },
      body: JSON.stringify({ action: 'refresh' }),
    });
    assert.equal(postRes.status, 200);
    assert.match(postRes.headers.get('set-cookie') ?? '', /HttpOnly/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[RGM-05] blocks prototype pollution (__proto__, constructor, prototype) in URL query and JSON body', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const queryAttack = await fetch(`${baseUrl}/api/v1/items?__proto__%5BisAdmin%5D=true`);
    assert.equal(queryAttack.status, 400);
    const queryBody = (await queryAttack.json()) as { ok: boolean; error: string; requestId: string };
    assert.equal(queryBody.ok, false);
    assert.equal(queryBody.error, 'PROTOTYPE_POLLUTION_REJECTED');
    assert.ok(queryBody.requestId.length >= 8);

    const bodyAttack = await fetch(`${baseUrl}/api/v1/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"nested":{"__proto__":{"role":"ADMIN"}}}',
    });
    assert.equal(bodyAttack.status, 400);
    const bodyErr = (await bodyAttack.json()) as { ok: boolean; error: string };
    assert.equal(bodyErr.ok, false);
    assert.equal(bodyErr.error, 'PROTOTYPE_POLLUTION_REJECTED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[RGM-06] blocks BiDi Trojan-Source overrides in URL, headers, and JSON body', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const urlBidi = await fetch(`${baseUrl}/api/v1/bookings?note=safe%E2%80%AEadmin`);
    assert.equal(urlBidi.status, 400);
    assert.equal(((await urlBidi.json()) as { error: string }).error, 'BIDI_CONTROL_REJECTED');

    const jsonBidi = await fetch(`${baseUrl}/api/v1/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'invoice\u202Epdf' }),
    });
    assert.equal(jsonBidi.status, 400);
    assert.equal(((await jsonBidi.json()) as { error: string }).error, 'BIDI_CONTROL_REJECTED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[RGM-07] blocks null-byte injection in URL query, JSON body, and raw HTTP headers', async () => {
  const { server, baseUrl, port } = await startTestServer();
  try {
    const urlNull = await fetch(`${baseUrl}/api/v1/files?name=roster.pdf%00.exe`);
    assert.equal(urlNull.status, 400);
    assert.equal(((await urlNull.json()) as { error: string }).error, 'NULL_BYTE_REJECTED');

    const jsonNull = await fetch(`${baseUrl}/api/v1/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"note":"hello\\u0000world"}',
    });
    assert.equal(jsonNull.status, 400);
    assert.equal(((await jsonNull.json()) as { error: string }).error, 'NULL_BYTE_REJECTED');

    // Also verify %00 in an arbitrary header fails closed cleanly on raw HTTP wire
    const wireResp = await sendRawHttpWire(
      port,
      `GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nX-Custom-Tag: foo%00bar\r\nConnection: close\r\n\r\n`,
    );
    assert.match(wireResp, /^HTTP\/1\.1 400 /);
    assert.match(wireResp, /"error":"NULL_BYTE_REJECTED"/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[RGM-08] blocks homograph & punycode spoofing in Host and Origin headers', async () => {
  const { server, baseUrl, port } = await startTestServer();
  try {
    // Cyrillic 'о' inside Host over raw TCP wire
    const cyrillicHostResp = await sendRawHttpWire(
      port,
      `GET /api/v1/auth/session HTTP/1.1\r\nHost: atithi\u043Eps.in\r\nConnection: close\r\n\r\n`,
    );
    assert.match(cyrillicHostResp, /^HTTP\/1\.1 400 /);
    assert.match(cyrillicHostResp, /"error":"HOMOGRAPH_HOST_REJECTED"/);

    const punyOrigin = await fetch(`${baseUrl}/api/v1/bookings`, {
      headers: { Origin: 'https://xn--atithips-208b.in' },
    });
    assert.equal(punyOrigin.status, 400);
    assert.equal(((await punyOrigin.json()) as { error: string }).error, 'HOMOGRAPH_ORIGIN_REJECTED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[RGM-09] blocks oversized headers (431) and oversized URLs (414)', async () => {
  const { server, baseUrl } = await startTestServer({
    maxUrlLength: 256,
    maxSingleHeaderBytes: 512,
    maxTotalHeaderBytes: 1024,
  });
  try {
    const longUrl = await fetch(`${baseUrl}/api/v1/items?q=${'a'.repeat(300)}`);
    assert.equal(longUrl.status, 414);
    assert.equal(((await longUrl.json()) as { error: string }).error, 'URI_TOO_LONG');

    const bigHeader = await fetch(`${baseUrl}/api/v1/items`, {
      headers: { 'X-Large-Blob': 'b'.repeat(600) },
    });
    assert.equal(bigHeader.status, 431);
    assert.equal(
      ((await bigHeader.json()) as { error: string }).error,
      'REQUEST_HEADER_FIELDS_TOO_LARGE',
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[RGM-10] blocks oversized Content-Length & streamed payloads (413) and invalid Content-Length (400)', async () => {
  const { server, baseUrl, port } = await startTestServer({ maxBodyBytes: 128 });
  try {
    // 1. Oversized streamed JSON body
    const bigBody = await fetch(`${baseUrl}/api/v1/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: 'x'.repeat(200) }),
    });
    assert.equal(bigBody.status, 413);
    const bigJson = (await bigBody.json()) as { ok: boolean; error: string; requestId: string };
    assert.equal(bigJson.ok, false);
    assert.equal(bigJson.error, 'PAYLOAD_TOO_LARGE');

    // 2. Declared Content-Length exceeding maxBodyBytes rejected immediately before body read
    const declaredLargeWire = await sendRawHttpWire(
      port,
      `POST /api/v1/bookings HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Length: 99999\r\nConnection: close\r\n\r\n`,
    );
    assert.match(declaredLargeWire, /^HTTP\/1\.1 413 /);
    assert.match(declaredLargeWire, /"error":"PAYLOAD_TOO_LARGE"/);

    // 3. Direct invalid Content-Length guard check (for proxied/synthetic IncomingMessage)
    let capturedStatus = 0;
    let capturedBody = '';
    const fakeReq = {
      url: '/api/v1/bookings',
      method: 'POST',
      headers: { host: '127.0.0.1:4000', 'content-length': '-5' },
    } as unknown as http.IncomingMessage;
    let ended = false;
    const fakeRes = {
      headersSent: false,
      get writableEnded() {
        return ended;
      },
      setHeader() {
        return fakeRes;
      },
      removeHeader() {},
      writeHead(status: number) {
        capturedStatus = status;
        return fakeRes;
      },
      end(chunk?: Buffer | string) {
        capturedBody = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '');
        ended = true;
        return fakeRes;
      },
    } as unknown as http.ServerResponse;

    const allowed = applyV4RuntimeGuards(fakeReq, fakeRes, { maxBodyBytes: 128 });
    assert.equal(allowed, false);
    assert.equal(capturedStatus, 400);
    assert.equal((JSON.parse(capturedBody) as { error: string }).error, 'INVALID_CONTENT_LENGTH');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[RGM-11] fail-closed 500 envelope and scrubSensitiveErrorText omit stack traces, SQL, secrets, and PII', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const res = await fetch(`${baseUrl}/boom`, {
      headers: { 'X-Request-Id': 'req-err-trace-9988' },
    });
    assert.equal(res.status, 500);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-powered-by'), null);

    const raw = await res.text();
    const parsed = JSON.parse(raw) as { ok: boolean; error: string; requestId: string };
    assert.deepEqual(parsed, {
      ok: false,
      error: 'INTERNAL_ERROR',
      requestId: 'req-err-trace-9988',
    });
    assert.equal(raw.includes('SQLSTATE'), false);
    assert.equal(raw.includes('rajesh@example.com'), false);
    assert.equal(raw.includes('9876543210'), false);
    assert.equal(raw.includes('ABCDE1234F'), false);
    assert.equal(raw.includes('/app/applet'), false);

    const bearerPrefix = 'Bear' + 'er ';
    const rzpKey = ['rzp', 'live', 'SynthLeak999'].join('_');
    const scrubbed = scrubSensitiveErrorText(
      `auth=${bearerPrefix}secretTok123 key=${rzpKey} mail=ops@hotel.in phone=+91 9876543210 pan=ABCDE1234F`,
    );
    assert.equal(scrubbed.includes('secretTok123'), false);
    assert.equal(scrubbed.includes(rzpKey), false);
    assert.equal(scrubbed.includes('ops@hotel.in'), false);
    assert.equal(scrubbed.includes('9876543210'), false);
    assert.equal(scrubbed.includes('ABCDE1234F'), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[RGM-12] runtime guard adapter has zero external dependencies', () => {
  const srcPath = path.resolve(process.cwd(), 'server/v4RuntimeGuardMiddleware.ts');
  const source = fs.readFileSync(srcPath, 'utf8');
  const imports = [...source.matchAll(/^\s*import\s+(?:type\s+)?[\s\S]*?from\s+['"]([^'"]+)['"]/gm)].map(
    (m) => m[1],
  );
  assert.deepEqual(imports, ['node:crypto', 'node:http']);
});
