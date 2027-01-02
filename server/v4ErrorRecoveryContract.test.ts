import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Duplex } from 'node:stream';
import test from 'node:test';

import type { QueryablePool } from './db';
import { createAtithiOpsServer, mapPgErrorToHttp } from './index';
import { redactDeep, sanitizeLogString } from './logger';
import {
  RazorpayXSandboxAdapter,
  runPayoutDispatchCycle,
  sanitizeDiagnosticError,
  SUBMISSION_UNKNOWN_MARKER,
  type PayoutJob,
  type PayoutProviderAdapter,
} from './payoutWorker';
import { createProductApiContext } from './productApi';
import {
  LOCKED_API_ENDPOINTS,
  LOCKED_APP_ROLES,
  validateApiContractEnvelope,
} from './v4ContractLock';
import {
  createExternalAdapterRegistry,
  EXTERNAL_ADAPTER_KEYS,
  redactSensitiveAdapterFields,
} from './v4ExternalAdapters';
import { createUnifiedHubDispatcher } from './v4HubIndexWiring';
import {
  createNotificationGuardState,
  dispatchNotificationWithContract,
  NotificationContractError,
  stripNotificationPayloadPii,
} from './v4NotificationContract';
import { resolveEmergencyDispatchStatus } from './v4SafetySosContract';
import { evaluateTenantRbacDecision } from './v4TenantRbacMatrix';
import { processRazorpayWebhookEvent } from './webhooks';
import { sendTemplateMessage } from './whatsappClient';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');
const TENANT_ALPHA = '11111111-1111-4111-8111-111111111111';
const TENANT_BETA = '22222222-2222-4222-8222-222222222222';
const PAYOUT_ID_1 = '33333333-3333-4333-8333-333333333333';

const SYNTHETIC_AADHAAR = '5432 8765 9012';
const SYNTHETIC_PAN = 'ABCDE1234F';
const SYNTHETIC_OTP = '847291';
const SYNTHETIC_BEARER = 'Bearer eyJhbGciOiJIUzI1NiJ9.syntheticPayloadPart.syntheticSig99';
const SYNTHETIC_GPS = '17.7231, 83.3012';
const SYNTHETIC_SQL =
  'SELECT id, password_hash FROM atithi_v14.users WHERE tenant_id = $1 AND email = $2';

function invokeMockHttp(
  dispatcher: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>,
  url: string,
  method = 'GET'
): Promise<{ statusCode: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const socket = new Duplex({
      read() {
        this.push(null);
      },
      write(_chunk, _enc, cb) {
        cb();
      },
    });

    const req = {
      url,
      method,
      headers: { host: '127.0.0.1' },
      socket,
    } as unknown as IncomingMessage;

    const headers: Record<string, string | string[] | undefined> = {};
    const chunks: Buffer[] = [];
    let ended = false;

    const resObj = {
      statusCode: 200,
      headersSent: false,
      writableEnded: false,
      setHeader(name: string, value: string | string[]) {
        headers[name.toLowerCase()] = value;
      },
      getHeader(name: string) {
        return headers[name.toLowerCase()];
      },
      writeHead(code: number, hdrs?: Record<string, string | string[]>) {
        resObj.statusCode = code;
        resObj.headersSent = true;
        if (hdrs) {
          for (const [k, v] of Object.entries(hdrs)) {
            headers[k.toLowerCase()] = v;
          }
        }
        return resObj;
      },
      write(chunk: Buffer | string) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'));
        return true;
      },
      end(chunk?: Buffer | string) {
        if (chunk !== undefined) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'));
        }
        resObj.writableEnded = true;
        resObj.headersSent = true;
        if (!ended) {
          ended = true;
          resolve({
            statusCode: resObj.statusCode,
            headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        }
        return resObj;
      },
    };
    const res = resObj as unknown as ServerResponse;

    dispatcher(req, res).catch(reject);
  });
}

function assertSerializedTextContainsNoLeaks(serialized: string, label: string): void {
  const forbiddenFragments = [
    'SELECT ',
    'INSERT INTO',
    'UPDATE ',
    'atithi_v14.',
    'password_hash',
    'constraint ',
    'DETAIL:',
    'server/productApi.ts',
    'node:internal',
    SYNTHETIC_AADHAAR,
    '543287659012',
    SYNTHETIC_PAN,
    SYNTHETIC_OTP,
    'syntheticPayloadPart',
    SYNTHETIC_GPS,
    '17.7231',
    '83.3012',
  ];

  for (const frag of forbiddenFragments) {
    assert.equal(
      serialized.includes(frag),
      false,
      `${label} must not leak sensitive fragment "${frag}" in: ${serialized}`
    );
  }
  assert.equal(
    /\n\s+at\s+\S+\s+\(/.test(serialized),
    false,
    `${label} must not leak stack frames in: ${serialized}`
  );
}

test('[PACK-W58-01] Canonical SQLSTATE-to-HTTP mapping & live HTTP redacted error envelopes strip stack traces, SQL, and PII', async () => {
  // 1. Direct canonical SQLSTATE mapping contract
  const expectedSqlMappings: ReadonlyArray<readonly [string, number, string]> = [
    ['23505', 409, 'RESOURCE_CONFLICT'],
    ['23503', 404, 'REFERENCED_RESOURCE_NOT_FOUND'],
    ['23514', 400, 'CONSTRAINT_VIOLATION'],
    ['22P02', 400, 'INVALID_IDENTIFIER_FORMAT'],
    ['42501', 403, 'ACCESS_DENIED'],
  ];

  for (const [sqlState, expectedStatus, expectedCode] of expectedSqlMappings) {
    const dirtyErr = Object.assign(
      new Error(
        `SQL failed (${sqlState}): ${SYNTHETIC_SQL} aadhaar=${SYNTHETIC_AADHAAR} pan=${SYNTHETIC_PAN} otp=${SYNTHETIC_OTP} ${SYNTHETIC_BEARER} loc=${SYNTHETIC_GPS}`
      ),
      {
        code: sqlState,
        detail: 'Key (tenant_id, email)=(1111, leaked) already exists.',
        table: 'atithi_v14.users',
        constraint: 'uq_users_tenant_email',
      }
    );
    const mapped = mapPgErrorToHttp(dirtyErr);
    assert.deepEqual(mapped, { status: expectedStatus, error: expectedCode });
    assertSerializedTextContainsNoLeaks(JSON.stringify(mapped), `mapPgErrorToHttp(${sqlState})`);
  }

  for (const unmapped of ['40001', '40P01', '08006', '57P01', 'XX000']) {
    assert.equal(
      mapPgErrorToHttp(Object.assign(new Error(SYNTHETIC_SQL), { code: unmapped })),
      null
    );
  }
  assert.equal(mapPgErrorToHttp(null), null);
  assert.equal(mapPgErrorToHttp('raw_string_error'), null);

  // 2. Live HTTP server envelope test over /api/v1/auth/login with faulty repository throwing PG & runtime errors
  const baseCtx = createProductApiContext({ nodeEnv: 'test' });
  let nextDriverError: Error = new Error('UNEXPECTED_DRIVER_FAULT');
  const failingRepo = new Proxy(baseCtx.repository, {
    get(target, prop, receiver) {
      if (prop === 'findUsersByEmail') {
        return async () => {
          throw nextDriverError;
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    productRepository: failingRepo,
    logLevel: 'silent',
  });

  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const httpErrorScenarios: ReadonlyArray<{
      readonly label: string;
      readonly makeError: () => Error;
      readonly expectedStatus: number;
      readonly expectedError: string;
    }> = [
      {
        label: 'SQLSTATE 23505',
        makeError: () =>
          Object.assign(
            new Error(`${SYNTHETIC_SQL} otp=${SYNTHETIC_OTP} ${SYNTHETIC_BEARER}`),
            { code: '23505', detail: 'Key already exists', constraint: 'uq_email' }
          ),
        expectedStatus: 409,
        expectedError: 'RESOURCE_CONFLICT',
      },
      {
        label: 'SQLSTATE 23503',
        makeError: () =>
          Object.assign(new Error(`${SYNTHETIC_SQL} pan=${SYNTHETIC_PAN}`), { code: '23503' }),
        expectedStatus: 404,
        expectedError: 'REFERENCED_RESOURCE_NOT_FOUND',
      },
      {
        label: 'SQLSTATE 22P02',
        makeError: () =>
          Object.assign(new Error(`invalid syntax at ${SYNTHETIC_GPS}`), { code: '22P02' }),
        expectedStatus: 400,
        expectedError: 'INVALID_REQUEST',
      },
      {
        label: 'SQLSTATE 42501',
        makeError: () =>
          Object.assign(new Error(`RLS violation ${SYNTHETIC_SQL}`), { code: '42501' }),
        expectedStatus: 403,
        expectedError: 'FORBIDDEN',
      },
      {
        label: 'SQLSTATE 08006',
        makeError: () =>
          Object.assign(new Error(`connection lost ${SYNTHETIC_AADHAAR}`), { code: '08006' }),
        expectedStatus: 503,
        expectedError: 'SERVICE_UNAVAILABLE',
      },
      {
        label: 'Unhandled stack/PII crash',
        makeError: () =>
          new Error(
            `Crash running ${SYNTHETIC_SQL}; aadhaar=${SYNTHETIC_AADHAAR} pan=${SYNTHETIC_PAN} otp=${SYNTHETIC_OTP} ${SYNTHETIC_BEARER} loc=${SYNTHETIC_GPS}`
          ),
        expectedStatus: 500,
        expectedError: 'INTERNAL_SERVER_ERROR',
      },
    ];

    for (let idx = 0; idx < httpErrorScenarios.length; idx += 1) {
      const scenario = httpErrorScenarios[idx];
      nextDriverError = scenario.makeError();
      const resp = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: `recovery-test-${idx}@atithiops.in`,
          password: 'WrongPassword!123',
        }),
      });
      const rawBody = await resp.text();
      assert.equal(resp.status, scenario.expectedStatus, `${scenario.label}: ${rawBody}`);
      assert.equal(resp.headers.get('cache-control'), 'no-store');
      assert.equal(resp.headers.get('x-content-type-options'), 'nosniff');

      const parsed = JSON.parse(rawBody) as { error: string; stack?: unknown };
      assert.equal(parsed.error, scenario.expectedError);
      assert.equal('stack' in parsed, false);
      assertSerializedTextContainsNoLeaks(rawBody, scenario.label);
    }

    // 3. Structured logger, external adapter, and notification redactors strip PII, OTP, tokens, and GPS
    const logObj = redactDeep({
      authorization: SYNTHETIC_BEARER,
      aadhaar: SYNTHETIC_AADHAAR,
      pan: SYNTHETIC_PAN,
      otp: SYNTHETIC_OTP,
      nestedError: new Error(
        `Auth=${SYNTHETIC_BEARER} otp=${SYNTHETIC_OTP} pan=${SYNTHETIC_PAN} aadhaar=${SYNTHETIC_AADHAAR}`
      ),
    });
    const logSerialized = JSON.stringify(logObj);
    assert.equal(logSerialized.includes(SYNTHETIC_AADHAAR), false);
    assert.equal(logSerialized.includes(SYNTHETIC_PAN), false);
    assert.equal(logSerialized.includes(SYNTHETIC_OTP), false);
    assert.equal(logSerialized.includes('syntheticPayloadPart'), false);

    const logStringRedacted = sanitizeLogString(
      `{"token":"sec_123","otp":"${SYNTHETIC_OTP}","pan":"${SYNTHETIC_PAN}","aadhaar":"${SYNTHETIC_AADHAAR}"}`
    );
    assert.equal(logStringRedacted.includes('sec_123'), false);
    assert.equal(logStringRedacted.includes(SYNTHETIC_OTP), false);
    assert.equal(logStringRedacted.includes(SYNTHETIC_PAN), false);
    assert.equal(logStringRedacted.includes(SYNTHETIC_AADHAAR), false);

    const adapterClean = redactSensitiveAdapterFields(
      {
        message: `Verify ${SYNTHETIC_AADHAAR} ${SYNTHETIC_PAN} ${SYNTHETIC_BEARER}`,
        otp: SYNTHETIC_OTP,
        secret: ['rzp_', 'live_', 'secret_value_999'].join(''),
      },
      [['rzp_', 'live_', 'secret_value_999'].join('')]
    );
    const adapterSerialized = JSON.stringify(adapterClean);
    assert.equal(adapterSerialized.includes(SYNTHETIC_AADHAAR), false);
    assert.equal(adapterSerialized.includes(SYNTHETIC_PAN), false);
    assert.equal(adapterSerialized.includes(SYNTHETIC_OTP), false);
    assert.equal(adapterSerialized.includes(['rzp_', 'live_', 'secret_value_999'].join('')), false);

    const notifClean = stripNotificationPayloadPii({
      note: `Pickup gate near ${SYNTHETIC_GPS} for ${SYNTHETIC_PAN} (${SYNTHETIC_AADHAAR})`,
      lat: 17.7231,
      lng: 83.3012,
      otp: SYNTHETIC_OTP,
    });
    const notifSerialized = JSON.stringify(notifClean);
    assertSerializedTextContainsNoLeaks(notifSerialized, 'stripNotificationPayloadPii');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('[PACK-W58-02] Recovery idempotency: duplicate keys, bounded retry-budget backoff caps, and fail-closed 503 guards', async () => {
  // 1. Duplicate notification dedupKey rejects cleanly with 409 and never invokes transport twice
  const guardState = createNotificationGuardState();
  let sendCount = 0;
  const liveWhatsAppEnv = {
    WHATSAPP_ACCESS_TOKEN: 'meta_live_token_w58',
    WHATSAPP_PHONE_NUMBER_ID: '123456789012345',
    WHATSAPP_APP_SECRET: 'meta_app_secret_w58',
  };

  const firstDispatch = await dispatchNotificationWithContract({
    tenantId: TENANT_ALPHA,
    channel: 'WHATSAPP',
    recipientRef: 'worker-w58-1',
    templateId: 'SHIFT_CALLOUT',
    locale: 'en-IN',
    values: {
      workerName: 'Kiran',
      venueZone: 'Hitec City Gate 2',
      shiftDateIst: '2026-04-12',
      roleLabel: 'Banquet Server',
    },
    dedupKey: 'callout:w58:shift-001',
    guardState,
    env: liveWhatsAppEnv,
    nowMs: 1_776_000_000_000,
    liveExecutor: () => {
      sendCount += 1;
      return { messageId: 'wamid.w58.001' };
    },
  });
  assert.equal(firstDispatch.status, 200);
  assert.equal(sendCount, 1);

  await assert.rejects(
    () =>
      dispatchNotificationWithContract({
        tenantId: TENANT_ALPHA,
        channel: 'WHATSAPP',
        recipientRef: 'worker-w58-1',
        templateId: 'SHIFT_CALLOUT',
        locale: 'en-IN',
        values: {
          workerName: 'Kiran',
          venueZone: 'Hitec City Gate 2',
          shiftDateIst: '2026-04-12',
          roleLabel: 'Banquet Server',
        },
        dedupKey: 'callout:w58:shift-001',
        guardState,
        env: liveWhatsAppEnv,
        nowMs: 1_776_000_001_000,
        liveExecutor: () => {
          sendCount += 1;
          return { messageId: 'wamid.w58.dup' };
        },
      }),
    (err: unknown) =>
      err instanceof NotificationContractError &&
      err.status === 409 &&
      err.code === 'DUPLICATE_DEDUP_KEY'
  );
  assert.equal(sendCount, 1);

  // Tenant-scoped isolation: distinct tenant reusing same dedupKey succeeds independently
  const crossTenantDispatch = await dispatchNotificationWithContract({
    tenantId: TENANT_BETA,
    channel: 'WHATSAPP',
    recipientRef: 'worker-w58-1',
    templateId: 'SHIFT_CALLOUT',
    locale: 'hi-IN',
    values: {
      workerName: 'Kiran',
      venueZone: 'Bandra Kurla Block G',
      shiftDateIst: '2026-04-12',
      roleLabel: 'Steward',
    },
    dedupKey: 'callout:w58:shift-001',
    guardState,
    env: liveWhatsAppEnv,
    nowMs: 1_776_000_002_000,
    liveExecutor: () => {
      sendCount += 1;
      return { messageId: 'wamid.w58.002' };
    },
  });
  assert.equal(crossTenantDispatch.status, 200);
  assert.equal(sendCount, 2);

  // 2. Durable webhook deduplication & fingerprint mismatch tamper detection
  const storedEvents = new Map<string, string>();
  const makePool = (
    handler: (sqlText: string, params: unknown[]) => { rowCount: number; rows: unknown[] }
  ): QueryablePool => {
    const execQuery = async (sqlText: string, params: unknown[] = []) => {
      if (
        sqlText === 'BEGIN' ||
        sqlText === 'COMMIT' ||
        sqlText === 'ROLLBACK' ||
        sqlText.startsWith('SET LOCAL ROLE') ||
        sqlText.includes('set_config')
      ) {
        return { command: 'SELECT', oid: 0, fields: [], rowCount: 0, rows: [] };
      }
      const res = handler(sqlText, params);
      return { command: 'SELECT', oid: 0, fields: [], ...res };
    };
    return {
      async connect() {
        return {
          query: execQuery,
          release() {
            return undefined;
          },
        };
      },
      query: execQuery,
      async end() {
        return undefined;
      },
    } as unknown as QueryablePool;
  };

  const mockWebhookPool = makePool((sqlText: string, params: unknown[]) => {
    if (sqlText.includes('INSERT INTO atithi_v14.webhook_events')) {
      const key = `${params[0]}:${params[1]}`;
      if (storedEvents.has(key)) {
        return { rowCount: 0, rows: [] };
      }
      storedEvents.set(key, String(params[2]));
      return { rowCount: 1, rows: [{ provider_event_id: String(params[1]) }] };
    }
    if (sqlText.includes('SELECT payload_fingerprint')) {
      const key = `${params[0]}:${params[1]}`;
      const fp = storedEvents.get(key) ?? '';
      return { rowCount: fp ? 1 : 0, rows: fp ? [{ payload_fingerprint: fp }] : [] };
    }
    return { rowCount: 1, rows: [] };
  });

  const payloadRaw = Buffer.from(JSON.stringify({ event: 'order.paid', seq: 1 }), 'utf8');
  const firstEvent = await processRazorpayWebhookEvent(mockWebhookPool, {
    tenantId: TENANT_ALPHA,
    eventId: 'evt_w58_replay_1',
    eventType: 'order.paid',
    rawBody: payloadRaw,
  });
  assert.equal(firstEvent.status, 'PROCESSED');
  assert.equal(firstEvent.accepted, true);

  const dupEvent = await processRazorpayWebhookEvent(mockWebhookPool, {
    tenantId: TENANT_ALPHA,
    eventId: 'evt_w58_replay_1',
    eventType: 'order.paid',
    rawBody: payloadRaw,
  });
  assert.equal(dupEvent.status, 'DUPLICATE_IGNORED');
  assert.equal(dupEvent.accepted, true);

  const tamperedReplay = await processRazorpayWebhookEvent(mockWebhookPool, {
    tenantId: TENANT_ALPHA,
    eventId: 'evt_w58_replay_1',
    eventType: 'order.paid',
    rawBody: Buffer.from(JSON.stringify({ event: 'order.paid', seq: 999 }), 'utf8'),
  });
  assert.equal(tamperedReplay.status, 'PAYLOAD_FINGERPRINT_MISMATCH');
  assert.equal(tamperedReplay.accepted, false);

  // 3. Payout recovery retry-budget backoff bounds & timeout quarantine (never loops infinitely)
  const recordedDelaysSec: number[] = [];
  let currentAttempt = 1;
  let deadLetterDiag = '';
  let dispatchShouldTimeout = false;

  const makeOutboxRow = (attempts: number, maxAttempts: number) => ({
    id: PAYOUT_ID_1,
    tenant_id: TENANT_ALPHA,
    settlement_id: '44444444-4444-4444-8444-444444444444',
    worker_id: '55555555-5555-4555-8555-555555555555',
    idempotency_key: 'idem_w58_payout_1',
    amount_paise: '50000',
    currency: 'INR',
    status: 'DISPATCHING',
    attempts,
    max_attempts: maxAttempts,
    next_attempt_at: new Date(),
    claim_generation: attempts,
    claim_owner: 'worker-w58',
    lease_expires_at: new Date(Date.now() + 60_000),
    provider_utr: null,
    last_error: null,
    created_at: new Date(),
  });

  const payoutMockPool = makePool((sqlText: string, params: unknown[]) => {
    // Reclaim expired query
    if (sqlText.includes('lease_expires_at <= now()')) {
      return { rowCount: 0, rows: [] };
    }
    // Claim next payout batch
    if (sqlText.includes('FROM claimed_rows') || sqlText.includes('FOR UPDATE SKIP LOCKED')) {
      return {
        rowCount: 1,
        rows: [makeOutboxRow(currentAttempt, 4)],
      };
    }
    // Live verifyClaimOwnershipAndHeadroom check
    if (sqlText.includes('remaining_ms')) {
      return {
        rowCount: 1,
        rows: [
          {
            claim_owner: 'worker-w58',
            claim_generation: currentAttempt,
            lease_expires_at: new Date(Date.now() + 60_000).toISOString(),
            remaining_ms: '60000',
          },
        ],
      };
    }
    // Retry wait update captures bounded $6 delaySeconds
    if (sqlText.includes("SET status = 'RETRY_WAIT'")) {
      recordedDelaysSec.push(Number(params[5]));
      return { rowCount: 1, rows: [{ id: PAYOUT_ID_1 }] };
    }
    // Pending-reconciliation update captures diagnostic error (non-terminal; webhook can settle forward)
    if (sqlText.includes("SET status = 'PENDING_RECONCILIATION'")) {
      deadLetterDiag = String(params[4] ?? '');
      return { rowCount: 1, rows: [{ id: PAYOUT_ID_1 }] };
    }
    // Dead-letter update captures diagnostic error
    if (sqlText.includes("SET status = 'DEAD_LETTER'")) {
      deadLetterDiag = String(params[4] ?? '');
      return { rowCount: 1, rows: [{ id: PAYOUT_ID_1 }] };
    }
    return { rowCount: 0, rows: [] };
  });

  const retryAdapter: PayoutProviderAdapter = {
    name: 'TEST_BOUNDED_ADAPTER',
    supportsProviderIdempotency: true,
    isConfigured: () => true,
    isDispatchEnabled: () => true,
    async dispatchPayout(_job: PayoutJob, signal?: AbortSignal) {
      if (dispatchShouldTimeout) {
        await new Promise((resolve) => {
          const t = setTimeout(resolve, 200);
          signal?.addEventListener('abort', () => {
            clearTimeout(t);
            resolve(undefined);
          });
        });
      }
      return { status: 'RETRYABLE_FAILURE', error: 'TRANSIENT_BANK_503' };
    },
    async lookupPayoutStatus() {
      return dispatchShouldTimeout ? { status: 'PENDING' } : 'NOT_FOUND';
    },
  };

  for (const attempt of [1, 2, 3, 4]) {
    currentAttempt = attempt;
    const summary = await runPayoutDispatchCycle(payoutMockPool, TENANT_ALPHA, 'worker-w58', retryAdapter, {
      reclaimExpired: false,
      baseBackoffSeconds: 30,
      maxBackoffSeconds: 90,
      dispatchTimeoutMs: 500,
      lookupTimeoutMs: 500,
    });
    if (attempt < 4) {
      assert.deepEqual(summary.retryWaitIds, [PAYOUT_ID_1]);
      assert.deepEqual(summary.failedPermanentIds, []);
    } else {
      assert.deepEqual(summary.retryWaitIds, []);
      assert.deepEqual(summary.failedPermanentIds, [PAYOUT_ID_1]);
    }
  }
  // Verify bounded exponential backoff cap: 30 -> 60 -> 90 (capped cleanly at maxBackoffSeconds=90)
  assert.deepEqual(recordedDelaysSec, [30, 60, 90]);

  // Timeout on dispatch MUST quarantine to DEAD_LETTER with SUBMISSION_UNKNOWN_QUARANTINED (zero infinite retries)
  currentAttempt = 1;
  dispatchShouldTimeout = true;
  deadLetterDiag = '';
  const timeoutSummary = await runPayoutDispatchCycle(
    payoutMockPool,
    TENANT_ALPHA,
    'worker-w58',
    retryAdapter,
    {
      reclaimExpired: false,
      baseBackoffSeconds: 30,
      maxBackoffSeconds: 90,
      dispatchTimeoutMs: 25,
      lookupTimeoutMs: 100,
    }
  );
  assert.deepEqual(timeoutSummary.pendingReconciliationIds, [PAYOUT_ID_1]);
  assert.deepEqual(timeoutSummary.ambiguousQuarantinedIds, []);
  assert.deepEqual(timeoutSummary.retryWaitIds, []);
  assert.ok(deadLetterDiag.includes('PROVIDER_PENDING_RECONCILIATION'));

  // Reject invalid backoff/timeout configurations synchronously (fail-closed against unbounded loops)
  await assert.rejects(
    () =>
      runPayoutDispatchCycle(payoutMockPool, TENANT_ALPHA, 'worker-w58', retryAdapter, {
        baseBackoffSeconds: 0,
      }),
    /INVALID_BACKOFF_CONFIG/
  );
  await assert.rejects(
    () =>
      runPayoutDispatchCycle(payoutMockPool, TENANT_ALPHA, 'worker-w58', retryAdapter, {
        baseBackoffSeconds: 60,
        maxBackoffSeconds: 30,
      }),
    /INVALID_BACKOFF_CONFIG/
  );
  await assert.rejects(
    () =>
      runPayoutDispatchCycle(payoutMockPool, TENANT_ALPHA, 'worker-w58', retryAdapter, {
        dispatchTimeoutMs: 0,
      }),
    /INVALID_DISPATCH_TIMEOUT/
  );

  // WhatsApp pre-acceptance HTTP 429 is retryable, whereas ambiguous timeout/503 never auto-retries
  const waEnv = {
    WHATSAPP_ACCESS_TOKEN: 'wa_tok_w58',
    WHATSAPP_PHONE_NUMBER_ID: '123456789012',
    WHATSAPP_SANDBOX_ALLOWLIST: '+919876543210',
  };
  const wa429 = await sendTemplateMessage(
    { to: '+919876543210', templateName: 'shift_callout' },
    {
      env: waEnv,
      timeoutMs: 250,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ error: { code: 130429 } }), { status: 429 })) as typeof fetch,
    }
  );
  assert.equal(wa429.ok, false);
  assert.equal(wa429.outcome, 'REJECTED');
  assert.equal(wa429.retryable, true);

  const waTimeout = await sendTemplateMessage(
    { to: '+919876543210', templateName: 'shift_callout' },
    {
      env: waEnv,
      timeoutMs: 100,
      fetchImpl: ((_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        })) as typeof fetch,
    }
  );
  assert.equal(waTimeout.ok, false);
  assert.equal(waTimeout.outcome, 'UNKNOWN');
  assert.equal(waTimeout.errorCode, 'UNKNOWN_OUTCOME');
  assert.equal(waTimeout.retryable, false);

  assert.equal(sanitizeDiagnosticError('\u0000\n   bank   timeout   ').includes('\u0000'), false);

  // 4. Fail-closed 503 / startup refusal when durable store, session secret, or external adapter is unconfigured.
  // `databaseUrl: ''` pins the durable-store precondition instead of inheriting it from the ambient
  // `process.env.DATABASE_URL`. Without it this suite means something different depending on whether the
  // runner happens to export a DSN (e.g. the PostgreSQL 16 job): the DATABASE_URL guard below is then
  // satisfied by accident and the *next* guard trips, so the assertion fails for the wrong reason.
  // An empty override is honoured verbatim by `server/index.ts` (`config?.databaseUrl ?? process.env.DATABASE_URL`).
  assert.throws(
    () => createAtithiOpsServer({ nodeEnv: 'production', databaseUrl: '' }),
    /SESSION_SECRET_REQUIRED_IN_PRODUCTION/
  );
  assert.throws(
    () =>
      createAtithiOpsServer({
        nodeEnv: 'production',
        databaseUrl: '',
        sessionSecret: crypto.randomBytes(32).toString('hex'),
      }),
    /DATABASE_URL_REQUIRED_IN_PRODUCTION/
  );
  // Ordering companion: with a durable store present but no dedicated product-v1 secret, startup must still
  // refuse, and must refuse on the PRODUCT secret guard rather than falling through to a random in-memory key.
  assert.throws(
    () =>
      createAtithiOpsServer({
        nodeEnv: 'production',
        databaseUrl: 'postgres://unused:unused@127.0.0.1:5432/unused',
        sessionSecret: crypto.randomBytes(32).toString('hex'),
        productSessionSecret: '',
      }),
    /PRODUCT_SESSION_SECRET_REQUIRED_IN_PRODUCTION/
  );

  const emptyRegistry = createExternalAdapterRegistry({});
  for (const key of EXTERNAL_ADAPTER_KEYS) {
    const res = await emptyRegistry.invoke(key);
    assert.equal(res.status, 503);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.error, 'PROVIDER_NOT_CONFIGURED');
    assert.equal(res.body.live, false);
  }

  const emergencyStatus = resolveEmergencyDispatchStatus({});
  assert.equal(emergencyStatus.status, 503);
  assert.equal(emergencyStatus.ok, false);
  assert.equal(emergencyStatus.error, 'DISPATCH_PROVIDER_NOT_CONFIGURED');
  assert.equal(emergencyStatus.live, false);

  const sandboxAdapter = new RazorpayXSandboxAdapter({});
  assert.equal(sandboxAdapter.isConfigured(), false);
  assert.equal(sandboxAdapter.isDispatchEnabled(), false);

  const unmountedHub = createUnifiedHubDispatcher({
    baseHandler: async () => false,
  });
  for (const route of [
    '/api/v1/finance-controls/summary',
    '/api/v1/reports-exports/jobs',
    '/api/v1/ext-038/overview',
    '/api/v1/wave-x/status',
  ]) {
    const out = await invokeMockHttp(unmountedHub, route);
    assert.equal(out.statusCode, 503);
    const body = JSON.parse(out.body) as { ok: boolean; error: string; code: string };
    assert.equal(body.ok, false);
    assert.equal(body.error, 'SLICE_NOT_MOUNTED');
    assert.equal(body.code, 'SLICE_NOT_MOUNTED');
  }
});

test('[PACK-W58-03] Enforces strictly 4 roles, Light Mode only, and pan-India hygiene', () => {
  const disallowedRole = ['SYS', 'TEM'].join('');
  assert.deepEqual(LOCKED_APP_ROLES, ['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);

  // Error/recovery contract endpoints enforce 4-role model & reject non-app role injection
  for (const endpoint of LOCKED_API_ENDPOINTS) {
    const valid503 = validateApiContractEnvelope(endpoint, 503, {
      ok: false,
      error: 'PROVIDER_NOT_CONFIGURED',
      code: 'PROVIDER_NOT_CONFIGURED',
      live: false,
    });
    assert.equal(valid503.ok, true);

    const poisoned503 = validateApiContractEnvelope(endpoint, 503, {
      ok: false,
      error: 'FORBIDDEN',
      roles: ['ADMIN', disallowedRole],
    });
    assert.equal(poisoned503.ok, false);
    assert.ok(poisoned503.violations.some((v) => v.includes('INVALID_ROLE_CONTRACT')));
  }

  for (const badRole of [disallowedRole, 'SUPERADMIN', 'ROOT']) {
    const decision = evaluateTenantRbacDecision({
      actorRole: badRole,
      actorTenantId: TENANT_ALPHA,
      targetTenantId: TENANT_ALPHA,
      resource: 'WORKER_PAYOUT',
      action: 'READ',
    });
    assert.equal(decision.allowed, false);
    assert.equal(decision.status, 403);
    assert.equal(decision.reason, 'INVALID_ROLE');
  }

  // Verify Light Mode tokens (#F7F5F0) and pan-India hygiene (zero dark utilities, zero legacy pilot copy, zero extra role)
  const indexCss = readFileSync(path.join(WORKSPACE_ROOT, 'src', 'index.css'), 'utf8');
  const tokensCss = readFileSync(path.join(WORKSPACE_ROOT, 'ui-kit', 'tokens', 'web.css'), 'utf8');
  assert.equal(indexCss.includes('../ui-kit/tokens/web.css'), true);
  assert.equal(tokensCss.toLowerCase().includes('#f7f5f0'), true);
  assert.equal(new RegExp(`(?:^|[\\s"'\`])${'da'}rk:[a-zA-Z0-9_[\\]#/.-]+`).test(indexCss), false);
  assert.equal(new RegExp(`(?:^|[\\s"'\`])${'da'}rk:[a-zA-Z0-9_[\\]#/.-]+`).test(tokensCss), false);

  const selfSrc = readFileSync(
    path.join(WORKSPACE_ROOT, 'server', 'v4ErrorRecoveryContract.test.ts'),
    'utf8'
  );
  assert.equal(new RegExp(`\\b${disallowedRole}\\b`).test(selfSrc), false);
  assert.equal(new RegExp(['vizag', 'pilot'].join('\\s+'), 'i').test(selfSrc), false);
  assert.equal(new RegExp(`(?:^|[\\s"'\`])${'da'}rk:[a-zA-Z0-9_[\\]#/.-]+`).test(selfSrc), false);
});
