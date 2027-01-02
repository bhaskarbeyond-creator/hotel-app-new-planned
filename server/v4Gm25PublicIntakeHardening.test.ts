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
