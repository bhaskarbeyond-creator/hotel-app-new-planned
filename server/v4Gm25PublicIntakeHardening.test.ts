/**
 * [P0-GM25-PUBLIC-INTAKE] Two P0s in the public (unauthenticated) intake surface, both in
 * server/gm25/gm25PublicIntakeRoutes.ts, both fixed with falsifiable tests.
 *
 * Vector 1 - the 8 KiB body cap did not apply to pre-parsed bodies. readJsonBodyStrict() began with
 * `if (req.body !== undefined && typeof req.body === 'object' && req.body !== null) return { ok: true,
 * payload: req.body }`, so the MAX_PUBLIC_INTAKE_BODY_BYTES accounting lived only on the `req.rawBody`
 * branch and on the stream the function reads itself. Any mount whose body was already parsed by
 * upstream middleware (Express body-parser, an API gateway that parses and re-serializes) or any harness
 * that sets req.body skipped the cap entirely: an arbitrarily large payload reached
 * validatePublicHotelsDemoIntake / validatePublicContactSupportIntake and then the repository, with the
 * PII scrubber and the audit snapshot running over the whole oversized object on the anonymous route.
 * Fix: measurePublicIntakeBodyBytes() accounts the same MAX_PUBLIC_INTAKE_BODY_BYTES budget over the
 * structure of an already-parsed body (own enumerable keys + string contents + JSON punctuation, depth
 * bounded) and returns the identical 413 PAYLOAD_TOO_LARGE the raw paths return.
 *
 * Vector 2 - the CSRF check failed OPEN when the double-submit cookie was absent and no verifier was
 * injected. validateCsrfFailClosed() only compared header-vs-cookie `if (cookieToken !== null && ...)`,
 * and `options.verifyCsrfToken` is optional (gm25Bootstrap.ts:112), so for any mount that does not wire
 * it (server/index.ts:742 does, the bootstrap's own default does not) a request with a >=16-character
 * `x-csrf-token` and NO cookie at all was accepted as CSRF-valid. An attacker does not need to read a
 * victim's cookie if there is nothing to compare against - one header of their choosing was enough,
 * which is exactly the attack the double-submit pattern exists to stop. Fix: no cookie AND no verifier
 * => refuse (fail closed), while a wired verifier remains a valid authority for cookieless clients.
 *
 * Proof the pre-fix behaviour really was as described: before these fixes, three pre-existing assertions
 * that send the header without a cookie flipped 503 -> 403, 201 -> 403 and 500 -> 403 in
 * server/v4Gm25Bootstrap.test.ts, and their fixtures were strengthened to send the real double-submit
 * cookie rather than relaxing the assertions.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  createGm25PublicIntakeRoutes,
  GM25_PUBLIC_DEMO_ROUTE,
  MAX_PUBLIC_INTAKE_BODY_BYTES,
  measurePublicIntakeBodyBytes,
  type Gm25PublicIntakeRepository,
} from './gm25/gm25PublicIntakeRoutes.js';

const VALID_CSRF = 'csrf_public_intake_hardening_0123456789';
const CLIENT_IP = '203.0.113.24';

function makeValidDemoPayload(overrides: Record<string, unknown> = {}) {
  return {
    venueName: 'Grand Bay Convention Resort',
    city: 'VISAKHAPATNAM',
    contactEmail: 'Director.Ops@GrandBay.in',
    shiftFocus: 'Banquet stewards and culinary assistants',
    estimatedHeadcount: 45,
    website_url_trap: '',
    ...overrides,
  };
}

function makeReq(params: {
  headers?: Record<string, string>;
  body?: unknown;
  rawBody?: string;
}): IncomingMessage & { body?: unknown; rawBody?: string } {
  return {
    method: 'POST',
    url: GM25_PUBLIC_DEMO_ROUTE,
    headers: params.headers ?? {},
    socket: { remoteAddress: CLIENT_IP },
    ...(params.body !== undefined ? { body: params.body } : {}),
    ...(params.rawBody !== undefined ? { rawBody: params.rawBody } : {}),
  } as unknown as IncomingMessage & { body?: unknown; rawBody?: string };
}

function makeRes() {
  let statusCode = 0;
  let rawText = '';
  const res = {
    headersSent: false,
    writeHead(status: number) {
      statusCode = status;
      res.headersSent = true;
    },
    end(chunk?: string | Buffer) {
      rawText = typeof chunk === 'string' ? chunk : chunk ? chunk.toString('utf8') : '';
    },
  };
  return {
    res: res as unknown as ServerResponse,
    read() {
      return { statusCode, json: rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null };
    },
  };
}

function harness(options: {
  verifyCsrfToken?: (token: string, req: IncomingMessage) => boolean;
  failRepository?: boolean;
} = {}) {
  const saved: unknown[] = [];
  const repo: Gm25PublicIntakeRepository = {
    async saveDemoRequest(input) {
      saved.push(input);
      if (options.failRepository) throw new Error('db_down');
      return { referenceId: 'demo_ref_hardening' };
    },
    async saveSupportTicket() {
      throw new Error('unused');
    },
  };
  const routes = createGm25PublicIntakeRoutes({
    repository: repo,
    rateLimitOptions: { env: { NODE_ENV: 'test', GM25_RATE_LIMIT_SALT: 'hardening-salt-0123456789' } },
    nowMs: () => Date.UTC(2027, 0, 2, 12, 0, 0),
    ...(options.verifyCsrfToken ? { verifyCsrfToken: options.verifyCsrfToken } : {}),
  });
  return { routes, saved };
}

const cookieHeaders = (extra: Record<string, string> = {}) => ({
  'x-csrf-token': VALID_CSRF,
  cookie: `atithi_csrf=${VALID_CSRF}`,
  ...extra,
});

// ---------------------------------------------------------------------------
// Vector 1: the size cap must apply to pre-parsed bodies too
// ---------------------------------------------------------------------------

test('1. an oversized PRE-PARSED body is refused with 413 PAYLOAD_TOO_LARGE and never reaches the repository', async () => {
  const { routes, saved } = harness();
  const mock = makeRes();
  const oversized = makeValidDemoPayload({ shiftFocus: 'A'.repeat(MAX_PUBLIC_INTAKE_BODY_BYTES * 2) });

  const handled = await routes.handleRequest(makeReq({ headers: cookieHeaders(), body: oversized }), mock.res);

  assert.equal(handled, true);
  assert.equal(mock.read().statusCode, 413);
  assert.equal(mock.read().json?.error, 'PAYLOAD_TOO_LARGE');
  assert.equal(saved.length, 0, 'an oversized anonymous payload must never reach the repository');
});

test('2. the cap is the SAME verdict however the body arrives (pre-parsed vs rawBody parity)', async () => {
  const { routes } = harness();
  const big = makeValidDemoPayload({ shiftFocus: 'B'.repeat(MAX_PUBLIC_INTAKE_BODY_BYTES * 2) });

  const preParsed = makeRes();
  await routes.handleRequest(makeReq({ headers: cookieHeaders(), body: big }), preParsed.res);

  const raw = makeRes();
  await routes.handleRequest(
    makeReq({ headers: cookieHeaders(), rawBody: JSON.stringify(big) }),
    raw.res
  );

  assert.equal(preParsed.read().statusCode, 413);
  assert.equal(raw.read().statusCode, 413, 'rawBody path must stay 413');
  assert.equal(preParsed.read().json?.error, raw.read().json?.error, 'one cap, one error code');
  assert.deepEqual(preParsed.read().json, raw.read().json, 'pre-parsed and raw verdicts must be byte-identical');
});

test('3. a legitimate pre-parsed body inside the cap still returns 201 (guard is not over-tight)', async () => {
  const { routes, saved } = harness();
  const mock = makeRes();
  const handled = await routes.handleRequest(
    makeReq({ headers: cookieHeaders(), body: makeValidDemoPayload() }),
    mock.res
  );
  assert.equal(handled, true);
  assert.equal(mock.read().statusCode, 201);
  assert.equal(saved.length, 1);
  assert.equal(mock.read().json?.referenceId, 'demo_ref_hardening');
});

test('4. nesting depth is bounded, and inherited (prototype) keys cannot inflate or bypass the accounting', async () => {
  const { routes, saved } = harness();

  const deep = makeRes();
  await routes.handleRequest(
    makeReq({
      headers: cookieHeaders(),
      body: makeValidDemoPayload({ a: { b: { c: { d: 'deep' } } } }),
    }),
    deep.res
  );
  assert.equal(deep.read().statusCode, 413, 'depth beyond the accepted shape is refused, not recursed into');

  // Junk that exists only on the prototype is not part of the payload. It must NOT be counted toward the
  // cap (the accounting walks own enumerable properties, so this body is refused by the schema, not by the
  // size guard) and it must not be accepted or persisted. If the accounting ever regressed to `for ... in`,
  // this 16 KiB inherited string would be counted and the verdict would turn into 413.
  const inherited = Object.create({ junk: 'C'.repeat(MAX_PUBLIC_INTAKE_BODY_BYTES * 2) }) as Record<string, unknown>;
  const clean = makeRes();
  const base = makeValidDemoPayload();
  for (const [key, value] of Object.entries(base)) inherited[key] = value;
  const handled = await routes.handleRequest(makeReq({ headers: cookieHeaders(), body: inherited }), clean.res);

  assert.equal(handled, true);
  assert.equal(clean.read().statusCode, 422, 'a non-plain object is rejected by the strict schema');
  assert.equal(clean.read().json?.error, 'VALIDATION_FAILED');
  assert.notEqual(clean.read().statusCode, 413, 'prototype junk must never be counted as payload bytes');
  assert.equal(saved.length, 0, 'inherited junk must not be persisted');
  assert.equal(JSON.stringify(clean.read().json).includes('CCCC'), false, 'and it must not echo into the response');
});

// ---------------------------------------------------------------------------
// Vector 2: CSRF must fail CLOSED with neither a cookie nor a verifier
// ---------------------------------------------------------------------------

test('5. a valid-length token with NO cookie and NO wired verifier is refused (403 CSRF_INVALID)', async () => {
  const { routes, saved } = harness();
  const mock = makeRes();
  const handled = await routes.handleRequest(
    makeReq({
      headers: { 'x-csrf-token': VALID_CSRF },
      body: makeValidDemoPayload(),
    }),
    mock.res
  );

  assert.equal(handled, true);
  assert.equal(mock.read().statusCode, 403);
  assert.equal(mock.read().json?.error, 'CSRF_INVALID');
  assert.equal(saved.length, 0, 'a CSRF-unverified request must not be persisted');
});

test('6. a wired verifier stays a valid authority for cookieless clients (no over-tightening)', async () => {
  const seen: string[] = [];
  const { routes, saved } = harness({
    verifyCsrfToken: (token) => {
      seen.push(token);
      return token === VALID_CSRF;
    },
  });
  const mock = makeRes();
  const handled = await routes.handleRequest(
    makeReq({ headers: { 'x-csrf-token': VALID_CSRF }, body: makeValidDemoPayload() }),
    mock.res
  );

  assert.equal(handled, true);
  assert.equal(mock.read().statusCode, 201, 'the injected verifier must still be able to authorize');
  assert.deepEqual(seen, [VALID_CSRF]);
  assert.equal(saved.length, 1);
});

test('7. the cheap guards run before the body is accepted: oversized + no CSRF yields CSRF_INVALID', async () => {
  const { routes, saved } = harness();
  const mock = makeRes();
  const handled = await routes.handleRequest(
    makeReq({
      headers: { 'x-csrf-token': VALID_CSRF },
      body: makeValidDemoPayload({ shiftFocus: 'D'.repeat(MAX_PUBLIC_INTAKE_BODY_BYTES * 2) }),
    }),
    mock.res
  );

  assert.equal(handled, true);
  assert.equal(mock.read().statusCode, 403, 'authenticate the intent before doing any body work');
  assert.equal(mock.read().json?.error, 'CSRF_INVALID');
  assert.equal(saved.length, 0);
});

// ===========================================================================
// ChatGPT Researcher VETO on 1dc6413 (5.5/10) - the four defects below are all pinned here.
//
// B1  the pre-parsed accounting counted JS `.length`, i.e. UTF-16 code units, not UTF-8 bytes. A
//     multibyte payload was independently reproduced as 9,177 wire bytes counted as ~3,190 "bytes":
//     accepted pre-parsed, 413 on the raw path. Same class of miss for escape-heavy bodies (`"` and
//     `\` cost 2 wire bytes per JS char). The accounting is now exact: every leaf is sized with
//     Buffer.byteLength(JSON.stringify(leaf), 'utf8').
// B2  `req.body` was consulted before `req.rawBody`, so the same request could get two different
//     verdicts depending on whether middleware had parsed it, and the pre-parsed branch compared
//     against the MAX_PUBLIC_INTAKE_BODY_BYTES constant instead of the caller's `maxBytes`. rawBody is
//     now authoritative when present, and the measurement honours maxBytes.
// B3  robustness: an enumerable GETTER that threw would have escaped as a 500 (or, worse, been
//     measured as a partial object), non-finite numbers (NaN/Infinity - impossible from JSON.parse)
//     and BigInt were silently sized, and members were materialized with Object.entries() before the
//     cap could short-circuit. Now: getters that throw fail closed with 400 INVALID_JSON,
//     non-JSON-representable values fail closed the same way, and members are read lazily.
// B4  CSRF fallback: a repeated `atithi_csrf` cookie made the double-submit comparison depend on
//     parser ordering (two cookies, two answers), an array `x-csrf-token` header presented two
//     credentials and silently took the first, and a throwing `verifyCsrfToken` callback would have
//     propagated as a 500 rather than a refusal. All three now fail closed with 403 CSRF_INVALID.
// ===========================================================================

const MAX_BODY = MAX_PUBLIC_INTAKE_BODY_BYTES;

/** Pads `field` with 3-byte rupee signs then 1-byte 'x's so the SERIALIZED JSON is exactly `targetBytes`. */
function payloadPaddedToExactBytes(base: Record<string, unknown>, field: string, targetBytes: number) {
  const overhead = Buffer.byteLength(JSON.stringify({ ...base, [field]: '' }), 'utf8');
  assert.ok(targetBytes > overhead, 'the target must exceed the fixed payload overhead');
  const rupees = Math.floor((targetBytes - overhead) / 3);
  let pad = '\u20B9'.repeat(rupees);
  let bytes = overhead + rupees * 3;
  while (bytes < targetBytes) {
    pad += 'x';
    bytes += 1;
  }
  const out = { ...base, [field]: pad };
  assert.equal(Buffer.byteLength(JSON.stringify(out), 'utf8'), targetBytes, 'pad math must land on the target exactly');
  return out;
}

/** Pads `field` with n double-quotes: n JS chars, 2n wire bytes (JSON escapes each one). */
function escapeHeavyPayload(base: Record<string, unknown>, field: string, quoteCount: number) {
  const out = { ...base, [field]: '"'.repeat(quoteCount) };
  const serialized = JSON.stringify(out);
  // Each quote is one JS char but two wire bytes once escaped, which is the whole reason a .length-based
  // count accepted this body: the wire form is roughly double what the JS form looked like.
  assert.equal(Buffer.byteLength(out[field] as string, 'utf8'), quoteCount, 'the JS string itself is 1 byte per char');
  assert.ok(
    Buffer.byteLength(serialized, 'utf8') > quoteCount * 1.5,
    `escaping must inflate the wire form, got ${Buffer.byteLength(serialized, 'utf8')} for ${quoteCount} quotes`
  );
  return out;
}

const readBodyErrorCode = (json: Record<string, unknown> | null) => String(json?.error ?? '');

test('[VETO-B1] exact UTF-8 accounting: a 9,177-byte multibyte JSON body is 413 even though its JS length is ~3.2k', async () => {
  const { routes, saved } = harness();
  const payload = payloadPaddedToExactBytes(makeValidDemoPayload(), 'shiftFocus', 9177);
  const serialized = JSON.stringify(payload);
  // The exact shape of the reported bug: big on the wire, small in JS.
  assert.equal(Buffer.byteLength(serialized, 'utf8'), 9177);
  assert.ok(serialized.length < 4000, `JS length should be far below the wire size, got ${serialized.length}`);
  assert.ok(serialized.length < MAX_BODY, 'and below the cap, which is why a .length-based count accepted it');

  const mock = makeRes();
  const handled = await routes.handleRequest(makeReq({ headers: cookieHeaders(), body: payload }), mock.res);
  assert.equal(handled, true);
  assert.equal(mock.read().statusCode, 413, 'wire bytes, not code units, decide');
  assert.equal(readBodyErrorCode(mock.read().json), 'PAYLOAD_TOO_LARGE');
  assert.equal(saved.length, 0);

  // The measurement itself is exact, not an estimate.
  const measured = measurePublicIntakeBodyBytes(payload, 1_000_000);
  assert.deepEqual(measured, { ok: true, bytes: 9177 });
});

test('[VETO-B1b] escape-heavy payloads are counted by wire bytes too (4,500 quotes = 9k wire bytes)', async () => {
  const { routes, saved } = harness();
  const payload = escapeHeavyPayload(makeValidDemoPayload(), 'shiftFocus', 4500);
  const serialized = JSON.stringify(payload);
  // What the old .length-based accounting saw vs what the wire actually carried.
  assert.ok((payload.shiftFocus as string).length < MAX_BODY, 'the JS string alone looks like it fits');
  assert.ok(Buffer.byteLength(serialized, 'utf8') > MAX_BODY, 'the escaped wire form does not');

  const mock = makeRes();
  await routes.handleRequest(makeReq({ headers: cookieHeaders(), body: payload }), mock.res);
  assert.equal(mock.read().statusCode, 413);
  assert.equal(readBodyErrorCode(mock.read().json), 'PAYLOAD_TOO_LARGE');
  assert.equal(saved.length, 0);
});

test('[VETO-B2] the 8,191 / 8,192 / 8,193-byte boundary is exact: nothing at or under the cap is refused as oversized', async () => {
  for (const target of [MAX_BODY - 1, MAX_BODY, MAX_BODY + 1]) {
    const { routes } = harness();
    const payload = payloadPaddedToExactBytes(makeValidDemoPayload(), 'shiftFocus', target);
    assert.equal(Buffer.byteLength(JSON.stringify(payload), 'utf8'), target);
    const mock = makeRes();
    await routes.handleRequest(makeReq({ headers: cookieHeaders(), body: payload }), mock.res);
    const code = readBodyErrorCode(mock.read().json);
    if (target <= MAX_BODY) {
      assert.notEqual(code, 'PAYLOAD_TOO_LARGE', `a ${target}-byte body is inside the cap and must not be refused for size`);
      assert.notEqual(mock.read().statusCode, 413, `no false 413 at ${target} bytes`);
    } else {
      assert.equal(mock.read().statusCode, 413, `a ${target}-byte body is over the cap`);
      assert.equal(code, 'PAYLOAD_TOO_LARGE');
    }
  }
});

test('[VETO-B2b] req.rawBody takes precedence over req.body, in both directions', async () => {
  // (a) raw is oversized while the parsed object is tiny -> the raw bytes must win => 413.
  const big = harness();
  const bigMock = makeRes();
  await big.routes.handleRequest(
    makeReq({
      headers: cookieHeaders(),
      body: makeValidDemoPayload(),
      rawBody: JSON.stringify(payloadPaddedToExactBytes(makeValidDemoPayload(), 'shiftFocus', MAX_BODY * 2)),
    }),
    bigMock.res
  );
  assert.equal(bigMock.read().statusCode, 413, 'raw bytes are authoritative when present');
  assert.equal(big.saved.length, 0);

  // (b) raw fits exactly at the cap while the parsed object is enormous -> the raw bytes must win => not 413.
  const small = harness();
  const smallRaw = JSON.stringify(payloadPaddedToExactBytes(makeValidDemoPayload(), 'shiftFocus', MAX_BODY));
  assert.equal(Buffer.byteLength(smallRaw, 'utf8'), MAX_BODY);
  const smallMock = makeRes();
  await small.routes.handleRequest(
    makeReq({ headers: cookieHeaders(), body: payloadPaddedToExactBytes(makeValidDemoPayload(), 'shiftFocus', MAX_BODY * 4), rawBody: smallRaw }),
    smallMock.res
  );
  assert.notEqual(smallMock.read().statusCode, 413, 'the parsed object must not veto a body that fits on the wire');
  assert.notEqual(readBodyErrorCode(smallMock.read().json), 'PAYLOAD_TOO_LARGE');
});

test('[VETO-B2c] measurePublicIntakeBodyBytes honours the caller maxBytes, not the module constant', () => {
  const payload = makeValidDemoPayload();
  const exact = Buffer.byteLength(JSON.stringify(payload), 'utf8');
  assert.deepEqual(measurePublicIntakeBodyBytes(payload, 1_000_000), { ok: true, bytes: exact });
  assert.deepEqual(measurePublicIntakeBodyBytes(payload, exact), { ok: true, bytes: exact }, 'the boundary is inclusive');
  assert.deepEqual(measurePublicIntakeBodyBytes(payload, exact - 1), { ok: false, reason: 'TOO_LARGE' });
  assert.deepEqual(measurePublicIntakeBodyBytes(payload, 64), { ok: false, reason: 'TOO_LARGE' }, 'a smaller reader cap must be enforced');
});

test('[VETO-B3] a throwing enumerable getter fails closed with 400 INVALID_JSON, never a 500 and never a partial measure', async () => {
  const { routes, saved } = harness();
  const base = makeValidDemoPayload();
  const hostile: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(base)) hostile[key] = value;
  Object.defineProperty(hostile, 'trap', {
    enumerable: true,
    get() {
      throw new Error('hostile getter');
    },
  });

  const mock = makeRes();
  const handled = await routes.handleRequest(makeReq({ headers: cookieHeaders(), body: hostile }), mock.res);
  assert.equal(handled, true);
  assert.equal(mock.read().statusCode, 400, 'fail closed on an unmeasurable body');
  assert.equal(readBodyErrorCode(mock.read().json), 'INVALID_JSON');
  assert.equal(saved.length, 0, 'nothing is persisted from a body that could not be measured');
});

test('[VETO-B3b] values JSON can never contain (NaN, Infinity, BigInt) are refused as INVALID_JSON, not silently sized', async () => {
  for (const bad of [NaN, Infinity, -Infinity]) {
    const { routes, saved } = harness();
    const mock = makeRes();
    await routes.handleRequest(
      makeReq({ headers: cookieHeaders(), body: makeValidDemoPayload({ estimatedHeadcount: bad }) }),
      mock.res
    );
    assert.equal(mock.read().statusCode, 400, `${String(bad)} is not JSON-representable`);
    assert.equal(readBodyErrorCode(mock.read().json), 'INVALID_JSON');
    assert.equal(saved.length, 0);
  }

  const bigintProbe = { venue: 'x', big: 10n };
  assert.deepEqual(measurePublicIntakeBodyBytes(bigintProbe, 1_000_000), { ok: false, reason: 'UNSERIALIZABLE' }, 'BigInt would throw inside JSON.stringify');
  const undefinedDropped = measurePublicIntakeBodyBytes({ a: 1, b: undefined, c: () => 1 }, 1_000_000);
  assert.deepEqual(undefinedDropped, { ok: true, bytes: Buffer.byteLength(JSON.stringify({ a: 1 }), 'utf8') }, 'undefined/function members are not emitted, so they are not counted');
  const arrayNulls = measurePublicIntakeBodyBytes([1, undefined, null], 1_000_000);
  assert.deepEqual(arrayNulls, { ok: true, bytes: Buffer.byteLength(JSON.stringify([1, null, null]), 'utf8') }, 'dropped array slots become null on the wire');
});

test('[VETO-B4] a repeated atithi_csrf cookie is refused instead of depending on parser order', async () => {
  const { routes, saved } = harness();
  const mock = makeRes();
  const handled = await routes.handleRequest(
    makeReq({
      headers: {
        'x-csrf-token': VALID_CSRF,
        cookie: `atithi_csrf=${VALID_CSRF}; atithi_csrf=${VALID_CSRF}`,
      },
      body: makeValidDemoPayload(),
    }),
    mock.res
  );
  assert.equal(handled, true);
  assert.equal(mock.read().statusCode, 403);
  assert.equal(readBodyErrorCode(mock.read().json), 'CSRF_INVALID');
  assert.equal(saved.length, 0);
});

test('[VETO-B4b] an array x-csrf-token header is refused rather than taking the first value', async () => {
  const { routes, saved } = harness();
  const req = {
    method: 'POST',
    url: GM25_PUBLIC_DEMO_ROUTE,
    headers: { 'x-csrf-token': [VALID_CSRF, VALID_CSRF], cookie: `atithi_csrf=${VALID_CSRF}` },
    socket: { remoteAddress: CLIENT_IP },
    body: makeValidDemoPayload(),
  } as unknown as Parameters<typeof routes.handleRequest>[0];
  const mock = makeRes();
  const handled = await routes.handleRequest(req, mock.res);
  assert.equal(handled, true);
  assert.equal(mock.read().statusCode, 403, 'two credentials in one header is not a CSRF-valid request');
  assert.equal(readBodyErrorCode(mock.read().json), 'CSRF_INVALID');
  assert.equal(saved.length, 0);
});

test('[VETO-B4c] a throwing verifyCsrfToken callback fails closed with 403 instead of escaping as a 500', async () => {
  let calls = 0;
  const { routes, saved } = harness({
    verifyCsrfToken: () => {
      calls += 1;
      throw new Error('verifier store exploded');
    },
  });
  const mock = makeRes();
  const handled = await routes.handleRequest(
    makeReq({ headers: cookieHeaders(), body: makeValidDemoPayload() }),
    mock.res
  );
  assert.equal(handled, true);
  assert.equal(calls, 1, 'the verifier was consulted');
  assert.equal(mock.read().statusCode, 403, 'an unknown answer to a CSRF question is a refusal');
  assert.equal(readBodyErrorCode(mock.read().json), 'CSRF_INVALID');
  assert.equal(saved.length, 0);
});
