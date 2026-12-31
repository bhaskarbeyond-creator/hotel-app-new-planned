/**
 * AtithiOps V4 — GM25 Express/HTTP Mount Adapter Loopback Integration Tests
 *
 * Exercises `server/gm25/gm25ExpressMount.ts` against a REAL loopback `http.createServer`
 * (port 0, random free port, 127.0.0.1) — no supertest, no mocks of the network layer.
 *
 * Covers:
 *   - GET  /api/v1/gm25/health                    -> 200, honest component booleans, zero secrets leaked
 *   - POST /api/v1/public/demo-requests|support   -> 503 DB_UNCONFIGURED when repository absent
 *   - POST public intake                           -> 403 CSRF_INVALID when CSRF header missing
 *   - POST public intake                           -> 429 + Retry-After when rate limit exceeded
 *   - POST /api/v1/webhooks/razorpayx-settlement  -> 503 when secret missing, 401 on bad HMAC,
 *                                                   replay rejection, 409 conflict, 200 valid idempotent intake
 *   - Zero raw PII leak in error responses (emails, mobiles, GPS pairs, secrets).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  mountGm25ExpressMount,
  scrubGm25Text,
  signGm25WebhookPayload,
  type Gm25ExpressMountOptions,
  type Gm25PublicIntakeRepository,
} from './gm25/gm25ExpressMount';

const TEST_WEBHOOK_SECRET = 'test-webhook-secret-0123456789abcdef';
const TEST_RATE_LIMIT_SALT = 'test-rate-limit-salt-0123456789';

interface LoopbackServer {
  url: string;
  close: () => Promise<void>;
}

async function startLoopbackServer(options: Gm25ExpressMountOptions): Promise<LoopbackServer> {
  const server = http.createServer();
  mountGm25ExpressMount(server, options);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

interface JsonResponse {
  status: number;
  headers: Headers;
  text: string;
  json(): unknown;
}

async function postJson(
  url: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {}
): Promise<JsonResponse> {
  const res = await fetch(`${url}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: () => JSON.parse(text) };
}

async function getJson(url: string, path: string): Promise<JsonResponse> {
  const res = await fetch(`${url}${path}`);
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: () => JSON.parse(text) };
}

const VALID_CSRF_HEADER = { 'X-CSRF-Token': 'c'.repeat(32) };

function validDemoBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    venueName: 'Taj Gateway Hotel',
    city: 'HYDERABAD',
    contactEmail: 'planner@example.com',
    shiftFocus: 'Housekeeping staffing for Q1',
    ...overrides,
  };
}

function validSupportBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    channel: 'VENUE_ENTERPRISE_DESK',
    city: 'VISAKHAPATNAM',
    subject: 'Settlement query',
    message: 'Need help with a settlement reconciliation request.',
    ...overrides,
  };
}

function buildSettlementBody(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    provider: 'RAZORPAYX',
    eventId: 'evt_gm25_0001',
    eventType: 'PROVIDER_SETTLED',
    settlementId: 'set_gm25_0001',
    payeeId: 'payee_gm25_0001',
    utr_reference: 'UTRGM25TEST0001',
    idempotency_key: 'idem_gm25_key_00000001',
    disbursementRail: 'BANK_DBT_NEFT',
    amountPaise: '10000',
    workerFeePaise: '0',
    eventTimestampMs: Date.now(),
    ...overrides,
  });
}

function signBody(rawBody: string, secret: string, prefix = 'sha256='): string {
  return `${prefix}${signGm25WebhookPayload(rawBody, secret)}`;
}

function stubRepository(): Gm25PublicIntakeRepository {
  return {
    saveDemoRequest: async () => ({ referenceId: 'ref-demo-0001' }),
    saveSupportTicket: async () => ({ referenceId: 'ref-support-0001' }),
  };
}

// ════════════════════════════════════════════════════════════════════════════════════════
// Health endpoint
// ════════════════════════════════════════════════════════════════════════════════════════

test('GET /api/v1/gm25/health -> 200 with honest component status and zero secrets leaked', async () => {
  const server = await startLoopbackServer({ env: {} });
  try {
    const res = await getJson(server.url, '/api/v1/gm25/health');
    assert.equal(res.status, 200);
    const body = res.json() as {
      ok: boolean;
      status: string;
      components: { database: { configured: boolean }; webhookSecret: { configured: boolean } };
    };
    assert.equal(body.ok, true);
    assert.equal(body.status, 'ok');
    assert.equal(body.components.database.configured, false);
    assert.equal(body.components.webhookSecret.configured, false);
    // The raw text must not leak any configured secret material.
    assert.ok(!res.text.includes('GM25_WEBHOOK_SECRET'));
  } finally {
    await server.close();
  }
});

test('health reports webhookSecret configured=true when the secret env is set, without leaking it', async () => {
  const server = await startLoopbackServer({ env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET } });
  try {
    const res = await getJson(server.url, '/api/v1/gm25/health');
    assert.equal(res.status, 200);
    const body = res.json() as {
      components: { webhookSecret: { configured: boolean }; database: { configured: boolean } };
    };
    assert.equal(body.components.webhookSecret.configured, true);
    assert.equal(body.components.database.configured, false);
    assert.ok(!res.text.includes(TEST_WEBHOOK_SECRET), 'health response must never echo the secret');
  } finally {
    await server.close();
  }
});

test('health reports database configured=true when a repository is injected', async () => {
  const server = await startLoopbackServer({ database: stubRepository() });
  try {
    const res = await getJson(server.url, '/api/v1/gm25/health');
    assert.equal(res.status, 200);
    const body = res.json() as { components: { database: { configured: boolean } } };
    assert.equal(body.components.database.configured, true);
  } finally {
    await server.close();
  }
});

// ════════════════════════════════════════════════════════════════════════════════════════
// Public intake: DB_UNCONFIGURED / CSRF_INVALID / rate limiting
// ════════════════════════════════════════════════════════════════════════════════════════

test('POST demo/support -> 503 DB_UNCONFIGURED when the repository is absent (zero fake persistence)', async () => {
  const server = await startLoopbackServer({ env: {} });
  try {
    const demo = await postJson(
      server.url,
      '/api/v1/public/demo-requests',
      validDemoBody(),
      VALID_CSRF_HEADER
    );
    assert.equal(demo.status, 503);
    assert.equal((demo.json() as { error: string }).error, 'DB_UNCONFIGURED');

    const support = await postJson(
      server.url,
      '/api/v1/public/support-tickets',
      validSupportBody(),
      VALID_CSRF_HEADER
    );
    assert.equal(support.status, 503);
    assert.equal((support.json() as { error: string }).error, 'DB_UNCONFIGURED');
  } finally {
    await server.close();
  }
});

test('POST demo/support -> 403 CSRF_INVALID when the CSRF header is missing', async () => {
  const server = await startLoopbackServer({ env: {}, database: stubRepository() });
  try {
    const demo = await postJson(server.url, '/api/v1/public/demo-requests', validDemoBody());
    assert.equal(demo.status, 403);
    assert.equal((demo.json() as { error: string }).error, 'CSRF_INVALID');

    const support = await postJson(server.url, '/api/v1/public/support-tickets', validSupportBody());
    assert.equal(support.status, 403);
    assert.equal((support.json() as { error: string }).error, 'CSRF_INVALID');
  } finally {
    await server.close();
  }
});

test('POST demo -> 429 + Retry-After when the rate limit is exceeded', async () => {
  const server = await startLoopbackServer({
    env: { GM25_RATE_LIMIT_SALT: TEST_RATE_LIMIT_SALT },
    database: stubRepository(),
    rateLimitOptions: {
      env: { GM25_RATE_LIMIT_SALT: TEST_RATE_LIMIT_SALT },
      rules: {
        'public.hotels.demo': { windowMs: 60_000, maxRequests: 2 },
        'public.contact.support': { windowMs: 60_000, maxRequests: 2 },
      },
    },
  });
  try {
    // First two requests are allowed (and persist successfully).
    for (let i = 0; i < 2; i += 1) {
      const res = await postJson(
        server.url,
        '/api/v1/public/demo-requests',
        validDemoBody(),
        VALID_CSRF_HEADER
      );
      assert.equal(res.status, 201, `request ${i + 1} should be accepted`);
    }
    // Third request exceeds the limit.
    const limited = await postJson(
      server.url,
      '/api/v1/public/demo-requests',
      validDemoBody(),
      VALID_CSRF_HEADER
    );
    assert.equal(limited.status, 429);
    assert.equal((limited.json() as { error: string }).error, 'RATE_LIMIT_EXCEEDED');
    const retryAfter = limited.headers.get('retry-after');
    assert.ok(retryAfter !== null, 'Retry-After header must be present');
    assert.ok(Number(retryAfter) >= 1, 'Retry-After must be a positive integer');
  } finally {
    await server.close();
  }
});

test('POST intake persists through the repository with a masked projection and returns 201', async () => {
  let receivedProjection: unknown = null;
  const repository: Gm25PublicIntakeRepository = {
    async saveDemoRequest(_input, projection) {
      receivedProjection = projection;
      return { referenceId: 'ref-demo-live' };
    },
    async saveSupportTicket() {
      return { referenceId: 'ref-support-live' };
    },
  };
  const server = await startLoopbackServer({ env: {}, database: repository });
  try {
    const res = await postJson(
      server.url,
      '/api/v1/public/demo-requests',
      validDemoBody({ contactEmail: 'user@example.com' }),
      VALID_CSRF_HEADER
    );
    assert.equal(res.status, 201);
    const body = res.json() as { ok: boolean; referenceId: string; submissionType: string };
    assert.equal(body.ok, true);
    assert.equal(body.referenceId, 'ref-demo-live');
    assert.equal(body.submissionType, 'DEMO_REQUEST');
    const projection = receivedProjection as {
      contactEmailMasked: string;
      contactHashSha256: string;
    };
    assert.ok(!projection.contactEmailMasked.includes('user@example.com'), 'projection must be masked');
    assert.equal(projection.contactHashSha256.length, 64);
  } finally {
    await server.close();
  }
});

// ════════════════════════════════════════════════════════════════════════════════════════
// Settlement webhook: secret / HMAC / replay / conflict / idempotency / ₹0 fee
// ════════════════════════════════════════════════════════════════════════════════════════

test('POST webhook -> 503 WEBHOOK_SECRET_UNCONFIGURED when the signing secret is missing', async () => {
  const server = await startLoopbackServer({ env: {} });
  try {
    const rawBody = buildSettlementBody();
    const res = await postJson(
      server.url,
      '/api/v1/webhooks/razorpayx-settlement',
      rawBody,
      { 'X-GM25-Signature': signBody(rawBody, TEST_WEBHOOK_SECRET) }
    );
    assert.equal(res.status, 503);
    assert.equal((res.json() as { error: string }).error, 'WEBHOOK_SECRET_UNCONFIGURED');
  } finally {
    await server.close();
  }
});

test('POST webhook -> 401 on a bad HMAC signature (and never echoes the secret)', async () => {
  const server = await startLoopbackServer({ env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET } });
  try {
    const rawBody = buildSettlementBody();
    const wrongSignature = crypto
      .createHmac('sha256', 'a-totally-different-secret-0123456789')
      .update(rawBody, 'utf8')
      .digest('hex');
    const res = await postJson(
      server.url,
      '/api/v1/webhooks/razorpayx-settlement',
      rawBody,
      { 'X-GM25-Signature': wrongSignature }
    );
    assert.equal(res.status, 401);
    const body = res.json() as { error: string };
    assert.ok(
      ['SIGNATURE_INVALID', 'SIGNATURE_LENGTH_MISMATCH', 'SIGNATURE_INVALID_FORMAT'].includes(body.error),
      `unexpected error code: ${body.error}`
    );
    assert.ok(!res.text.includes(TEST_WEBHOOK_SECRET), 'error response must not echo the secret');
  } finally {
    await server.close();
  }
});

test('POST webhook -> 202 ACCEPTED_NEW on a valid intake, then 200 IDEMPOTENT_REPLAY on an identical replay', async () => {
  const server = await startLoopbackServer({ env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET } });
  try {
    const rawBody = buildSettlementBody();
    const signature = signBody(rawBody, TEST_WEBHOOK_SECRET);

    const first = await postJson(server.url, '/api/v1/webhooks/razorpayx-settlement', rawBody, {
      'X-GM25-Signature': signature,
    });
    assert.equal(first.status, 202);
    const firstBody = first.json() as {
      ok: boolean;
      disposition: string;
      state: string;
      settlementId: string;
    };
    assert.equal(firstBody.ok, true);
    assert.equal(firstBody.disposition, 'ACCEPTED_NEW');
    assert.equal(firstBody.state, 'CONFIRMED_SETTLED');
    assert.equal(firstBody.settlementId, 'set_gm25_0001');

    // Identical replay of the same signed payload -> idempotent success.
    const replay = await postJson(server.url, '/api/v1/webhooks/razorpayx-settlement', rawBody, {
      'X-GM25-Signature': signature,
    });
    assert.equal(replay.status, 200);
    const replayBody = replay.json() as { disposition: string };
    assert.equal(replayBody.disposition, 'IDEMPOTENT_REPLAY');
  } finally {
    await server.close();
  }
});

test('POST webhook -> 400 replay rejection for a stale event timestamp', async () => {
  const server = await startLoopbackServer({ env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET } });
  try {
    const rawBody = buildSettlementBody({
      idempotency_key: 'idem_gm25_key_00000009',
      eventTimestampMs: Date.now() - 10 * 60 * 1000, // 10 minutes in the past (> 5 min skew)
    });
    const res = await postJson(server.url, '/api/v1/webhooks/razorpayx-settlement', rawBody, {
      'X-GM25-Signature': signBody(rawBody, TEST_WEBHOOK_SECRET),
    });
    assert.equal(res.status, 400);
    assert.equal((res.json() as { error: string }).error, 'TIMESTAMP_STALE');
  } finally {
    await server.close();
  }
});

test('POST webhook -> 409 CONFLICT when a replayed idempotency key carries a mutated payload', async () => {
  const server = await startLoopbackServer({ env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET } });
  try {
    const firstRaw = buildSettlementBody({ amountPaise: '10000' });
    const first = await postJson(server.url, '/api/v1/webhooks/razorpayx-settlement', firstRaw, {
      'X-GM25-Signature': signBody(firstRaw, TEST_WEBHOOK_SECRET),
    });
    assert.equal(first.status, 202);

    // Same idempotency_key + utr_reference, but a mutated amount -> conflict.
    const mutatedRaw = buildSettlementBody({ amountPaise: '20000' });
    const conflict = await postJson(server.url, '/api/v1/webhooks/razorpayx-settlement', mutatedRaw, {
      'X-GM25-Signature': signBody(mutatedRaw, TEST_WEBHOOK_SECRET),
    });
    assert.equal(conflict.status, 409);
    assert.equal((conflict.json() as { error: string }).error, 'IDEMPOTENCY_PAYLOAD_CONFLICT');
  } finally {
    await server.close();
  }
});

test('POST webhook -> 422 NON_ZERO_WORKER_FEE_FORBIDDEN enforces the ₹0 worker-fee invariant', async () => {
  const server = await startLoopbackServer({ env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET } });
  try {
    const rawBody = buildSettlementBody({ workerFeePaise: '150' });
    const res = await postJson(server.url, '/api/v1/webhooks/razorpayx-settlement', rawBody, {
      'X-GM25-Signature': signBody(rawBody, TEST_WEBHOOK_SECRET),
    });
    assert.equal(res.status, 422);
    assert.equal((res.json() as { error: string }).error, 'NON_ZERO_WORKER_FEE_FORBIDDEN');
  } finally {
    await server.close();
  }
});

test('POST webhook -> 422 ZERO_WALLET_INVARIANT_VIOLATION rejects wallet custody fields', async () => {
  const server = await startLoopbackServer({ env: { GM25_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET } });
  try {
    const rawBody = buildSettlementBody({ walletId: 'wallet_123' });
    const res = await postJson(server.url, '/api/v1/webhooks/razorpayx-settlement', rawBody, {
      'X-GM25-Signature': signBody(rawBody, TEST_WEBHOOK_SECRET),
    });
    assert.equal(res.status, 422);
    assert.equal((res.json() as { error: string }).error, 'ZERO_WALLET_INVARIANT_VIOLATION');
  } finally {
    await server.close();
  }
});

// ════════════════════════════════════════════════════════════════════════════════════════
// Zero raw PII leak in error responses
// ════════════════════════════════════════════════════════════════════════════════════════

test('repository errors are scrubbed before reaching the client (zero raw PII / GPS leak)', async () => {
  const rawEmail = 'leak@example.com';
  const rawPhone = '9876543210';
  const rawCoords = '12.8506,79.0567';
  const repository: Gm25PublicIntakeRepository = {
    async saveDemoRequest() {
      throw new Error(
        `Persistence failed for ${rawEmail} on ${rawPhone} near ${rawCoords}; token=Bearer abc.def.ghi`
      );
    },
    async saveSupportTicket() {
      throw new Error('unreachable');
    },
  };
  const server = await startLoopbackServer({ env: {}, database: repository });
  try {
    const res = await postJson(
      server.url,
      '/api/v1/public/demo-requests',
      validDemoBody(),
      VALID_CSRF_HEADER
    );
    assert.equal(res.status, 500);
    assert.ok(!res.text.includes(rawEmail), 'raw email must not leak in error response');
    assert.ok(!res.text.includes(rawPhone), 'raw phone must not leak in error response');
    assert.ok(!res.text.includes(rawCoords), 'raw GPS coordinates must not leak in error response');
    const body = res.json() as { error: string; message: string };
    assert.equal(body.error, 'INTERNAL_ERROR');
    assert.ok(body.message.includes('[REDACTED_EMAIL]'), 'email should be redacted');
    assert.ok(body.message.includes('[REDACTED_PHONE]'), 'phone should be redacted');
    assert.ok(body.message.includes('[REDACTED_GPS]'), 'GPS pair should be redacted');
  } finally {
    await server.close();
  }
});

test('scrubber redacts PII, GPS, and secret material from arbitrary strings (unit guard)', () => {
  const dirty =
    'user@example.com called 9876543210; aadhaar 1234-5678-9012; PAN ABCDE1234F at 12.8506,79.0567 ' +
    'with Authorization: Bearer abc.def.ghi and atithi_csrf=topsecret';
  const clean = scrubGm25Text(dirty);
  assert.ok(!clean.includes('user@example.com'));
  assert.ok(!clean.includes('9876543210'));
  assert.ok(!clean.includes('1234-5678-9012'));
  assert.ok(!clean.includes('ABCDE1234F'));
  assert.ok(!clean.includes('12.8506,79.0567'));
  assert.ok(clean.includes('[REDACTED_EMAIL]'));
  assert.ok(clean.includes('[REDACTED_PHONE]'));
  assert.ok(clean.includes('[REDACTED_AADHAAR]'));
  assert.ok(clean.includes('[REDACTED_PAN]'));
  assert.ok(clean.includes('[REDACTED_GPS]'));
  assert.ok(clean.includes('[REDACTED_TOKEN]'));
  assert.ok(!clean.includes('topsecret'));
});
