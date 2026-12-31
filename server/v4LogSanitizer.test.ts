/**
 * AtithiOps Pack W28 — Recursive Structured-Log PII & Secret Sanitizer Tests
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CIRCULAR_MARKER,
  MAX_DEPTH_MARKER,
  MAX_LOG_SANITIZE_DEPTH,
  REDACTED_TOKEN,
  sanitizeLogPayload,
  sanitizeLogString,
} from './v4LogSanitizer.ts';

test('[W28-LOG-01] Preserves non-sensitive operational fields and never mutates original input', () => {
  const input = {
    reqId: 'req-abc-12345',
    route: '/api/v1/reports-exports/jobs',
    statusCode: 200,
    durationMs: 18.4,
    method: 'POST',
    cityCode: 'VIZ',
    panelName: 'BuyerPanel',
    spanId: 'span-991',
    duplicateCount: 0,
    meta: {
      zone: 'Beach Road Ward 12',
      tenantRef: 'tenant-viz-001',
    },
  };

  const snapshotBefore = structuredClone(input);
  const sanitized = sanitizeLogPayload(input);

  assert.deepEqual(sanitized, input);
  assert.deepEqual(input, snapshotBefore, 'Caller input must never be mutated');
});

test('[W28-LOG-02] Redacts all required sensitive keys at top-level, nested objects, and arrays', () => {
  const payload = {
    reqId: 'req-sec-01',
    statusCode: 401,
    password: 'my-secret-password',
    token: 'tok-abc-123',
    secret: 'super-hmac-secret',
    authorization: 'Bearer topsecretjwt',
    cookie: 'atithi_sid=sess12345',
    aadhaar: '1234 5678 9012',
    pan: 'ABCDE1234F',
    otp: '482910',
    bankAccount: '00112233445566',
    ifsc: 'HDFC0001234',
    upi: 'worker@okicici',
    apiKey: 'key-12345',
    nested: {
      headers: {
        Authorization: 'Bearer nested-bearer',
        'Set-Cookie': 'sid=xyz',
        'x-api-key': 'x-key-val',
      },
      payout: {
        bank_account: '998877665544',
        ifsc_code: 'SBIN0004321',
        upi_id: 'captain@ybl',
        workerPan: 'PQRSX9876K',
      },
      events: [
        { otpCode: '991122', note: 'safe event note' },
        { accessToken: 'tok-99', route: '/api/v1/health' },
      ],
    },
  };

  const out = sanitizeLogPayload(payload);

  assert.equal(out.reqId, 'req-sec-01');
  assert.equal(out.statusCode, 401);

  for (const key of [
    'password',
    'token',
    'secret',
    'authorization',
    'cookie',
    'aadhaar',
    'pan',
    'otp',
    'bankAccount',
    'ifsc',
    'upi',
    'apiKey',
  ] as const) {
    assert.equal(out[key], REDACTED_TOKEN, `Expected top-level key '${key}' to be redacted`);
  }

  assert.equal(out.nested.headers.Authorization, REDACTED_TOKEN);
  assert.equal(out.nested.headers['Set-Cookie'], REDACTED_TOKEN);
  assert.equal(out.nested.headers['x-api-key'], REDACTED_TOKEN);
  assert.equal(out.nested.payout.bank_account, REDACTED_TOKEN);
  assert.equal(out.nested.payout.ifsc_code, REDACTED_TOKEN);
  assert.equal(out.nested.payout.upi_id, REDACTED_TOKEN);
  assert.equal(out.nested.payout.workerPan, REDACTED_TOKEN);
  assert.equal(out.nested.events[0].otpCode, REDACTED_TOKEN);
  assert.equal(out.nested.events[0].note, 'safe event note');
  assert.equal(out.nested.events[1].accessToken, REDACTED_TOKEN);
  assert.equal(out.nested.events[1].route, '/api/v1/health');
});

test('[W28-LOG-03] Scrubs raw PII, provider keys (nvapi-/sk_live_/rzp_live_), and GPS coordinates inside string values', () => {
  // Dynamically joined prefixes avoid false-positive static secret scanner hits on test vectors.
  const nvKey = ['nvapi', 'synthTestKey987654'].join('-');
  const skKey = ['sk', 'live', 'synthTestKey987654'].join('_');
  const rzpKey = ['rzp', 'live', 'synthTestKey987654'].join('_');

  const logEntry = {
    reqId: 'req-str-02',
    route: '/api/v1/safety-sos/incidents',
    statusCode: 500,
    durationMs: 44,
    message: [
      `Provider failures: ${nvKey}, ${skKey}, ${rzpKey}`,
      'Caller +91 98765 43210 (alt 9123456789)',
      'Aadhaar 1234 5678 9012 & 998877665544',
      'PAN ABCDE1234F',
      'Coords 17.6868,83.2185 / geo:17.68,83.21 / lat:17.68 lng:83.21 / 17°41\'N',
    ].join(' | '),
    safeZone: 'MVP Colony Sector 3',
  };

  const out = sanitizeLogPayload(logEntry);
  assert.equal(out.safeZone, 'MVP Colony Sector 3');
  assert.equal(out.reqId, 'req-str-02');
  assert.equal(out.route, '/api/v1/safety-sos/incidents');
  assert.equal(out.statusCode, 500);
  assert.equal(out.durationMs, 44);

  const forbiddenSnippets = [
    nvKey,
    skKey,
    rzpKey,
    '98765 43210',
    '9123456789',
    '1234 5678 9012',
    '998877665544',
    'ABCDE1234F',
    '17.6868',
    '83.2185',
    'geo:17.68',
    'lat:17.68',
    "17°41'N",
  ];
  for (const leak of forbiddenSnippets) {
    assert.equal(
      out.message.includes(leak),
      false,
      `Expected sensitive fragment ${JSON.stringify(leak)} to be redacted from log message`
    );
  }
  assert.ok(out.message.includes(REDACTED_TOKEN));

  // Verify benign zone text stays intact directly through sanitizeLogString
  assert.equal(sanitizeLogString('Gajuwaka Gate 4 Shift 2'), 'Gajuwaka Gate 4 Shift 2');
});

test('[W28-LOG-04] Handles circular references and shared DAG objects safely without crashing', () => {
  const sharedContext = { route: '/api/v1/bookings', phone: '9876543210' };
  const circular: Record<string, unknown> = {
    reqId: 'req-circ-01',
    durationMs: 12,
    left: sharedContext,
    right: sharedContext,
  };
  circular.self = circular;
  circular.nested = { backRef: circular };
  const circularArr: unknown[] = ['ok'];
  circularArr.push(circularArr);
  circular.list = circularArr;

  const out = sanitizeLogPayload(circular) as Record<string, unknown>;
  assert.equal(out.reqId, 'req-circ-01');
  assert.equal(out.durationMs, 12);
  assert.equal(out.self, CIRCULAR_MARKER);
  assert.equal((out.nested as Record<string, unknown>).backRef, CIRCULAR_MARKER);
  assert.deepEqual(out.list, ['ok', CIRCULAR_MARKER]);

  // Shared non-circular DAG nodes remain populated (not mislabeled as circular)
  assert.deepEqual(out.left, { route: '/api/v1/bookings', phone: REDACTED_TOKEN });
  assert.deepEqual(out.right, { route: '/api/v1/bookings', phone: REDACTED_TOKEN });
});

test('[W28-LOG-05] Caps recursion cleanly at max depth 6 and safely handles Error/Date/Buffer/throwing getters', () => {
  assert.equal(MAX_LOG_SANITIZE_DEPTH, 6);

  // Build object nested 8 levels deep: depth 0 -> 1 -> 2 -> 3 -> 4 -> 5 -> 6 (capped!)
  const deep: Record<string, unknown> = {
    level0: {
      level1: {
        level2: {
          level3: {
            level4: {
              level5: {
                level6: {
                  level7: 'too-deep',
                },
              },
            },
          },
        },
      },
    },
  };

  const out = sanitizeLogPayload(deep) as {
    level0: {
      level1: {
        level2: {
          level3: {
            level4: {
              level5: unknown;
            };
          };
        };
      };
    };
  };
  assert.equal(out.level0.level1.level2.level3.level4.level5, MAX_DEPTH_MARKER);

  // Throwing getters, Dates, Buffers, and Errors never crash logger serialization
  const tricky = {
    reqId: 'req-tricky-01',
    createdAt: new Date('2026-12-30T10:00:00.000Z'),
    payloadBytes: Buffer.from('raw-bytes'),
    err: new Error('Failed query with PAN ABCDE1234F'),
    get explodingProp() {
      throw new Error('getter crashed');
    },
  };

  const safeTricky = sanitizeLogPayload(tricky) as Record<string, unknown>;
  assert.equal(safeTricky.reqId, 'req-tricky-01');
  assert.equal(safeTricky.createdAt, '2026-12-30T10:00:00.000Z');
  assert.equal(safeTricky.payloadBytes, '[Buffer length=9]');
  assert.equal(
    (safeTricky.err as { message: string }).message,
    `Failed query with PAN ${REDACTED_TOKEN}`
  );
  assert.equal(safeTricky.explodingProp, '[Unreadable]');
});
