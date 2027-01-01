import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  ApiDomainError,
  mapErrorToHttpEnvelope,
  resolveSafeRequestId,
  writeApiErrorResponse,
} from './v4ApiErrorEnvelope';

interface PgDriverErrorLike extends Error {
  code: string;
  detail?: string;
  hint?: string;
  schema?: string;
  table?: string;
  column?: string;
  constraint?: string;
  query?: string;
}

function makePgError(
  sqlState: string,
  extra: Partial<PgDriverErrorLike> = {}
): PgDriverErrorLike {
  const err = new Error(
    extra.message ??
      `ERROR: SQLSTATE ${sqlState} on table "atithi_v14.payout_ledger" SQL: INSERT INTO atithi_v14.payout_ledger VALUES ('9876543210', '1234-5678-9012')`
  ) as PgDriverErrorLike;
  err.code = sqlState;
  err.schema = extra.schema ?? 'atithi_v14';
  err.table = extra.table ?? 'payout_ledger';
  err.column = extra.column ?? 'normalized_utr';
  err.constraint = extra.constraint ?? 'uq_payout_ledger_tenant_utr';
  err.detail =
    extra.detail ??
    'Key (tenant_id, normalized_utr)=(ten_secret_01, UTR998877) already exists. PII=9876543210';
  err.hint = extra.hint ?? 'Check SELECT * FROM atithi_v14.tenants';
  err.query =
    extra.query ??
    "SELECT worker_phone, aadhaar_hash FROM atithi_v14.workers WHERE tenant_id = 'secret'";
  return err;
}

const FORBIDDEN_LEAK_SUBSTRINGS = [
  'atithi_v14',
  'payout_ledger',
  'normalized_utr',
  'uq_payout_ledger',
  'ten_secret_01',
  'UTR998877',
  '9876543210',
  '1234-5678-9012',
  'SELECT ',
  'INSERT INTO',
  'aadhaar_hash',
  'at Object.<anonymous>',
  '.test.ts',
];

function assertStrictMinimalEnvelope(
  body: unknown,
  expectedCode: string,
  expectedRetryable: boolean,
  expectedRequestId?: string
): void {
  assert.equal(typeof body, 'object');
  assert.notEqual(body, null);
  const record = body as Record<string, unknown>;
  assert.deepEqual(Object.keys(record).sort(), ['code', 'ok', 'requestId', 'retryable']);
  assert.equal(record.ok, false);
  assert.equal(record.code, expectedCode);
  assert.equal(record.retryable, expectedRetryable);
  if (expectedRequestId) {
    assert.equal(record.requestId, expectedRequestId);
  } else {
    assert.match(String(record.requestId), /^req_[0-9a-f]{24}$/);
  }

  const serialized = JSON.stringify(body);
  for (const needle of FORBIDDEN_LEAK_SUBSTRINGS) {
    assert.equal(
      serialized.includes(needle),
      false,
      `Envelope leaked forbidden substring "${needle}": ${serialized}`
    );
  }
}

test('01. Translates every required PostgreSQL SQLSTATE code accurately with minimal envelope and zero leakage', () => {
  const reqId = 'req-pg-mapping-01';

  const dup = mapErrorToHttpEnvelope(makePgError('23505'), { requestId: reqId });
  assert.equal(dup.status, 409);
  assertStrictMinimalEnvelope(dup.body, 'RESOURCE_CONFLICT', false, reqId);

  const fkInsert = mapErrorToHttpEnvelope(
    makePgError('23503', {
      detail: 'Key (property_id)=(prop_1) is not present in table "properties".',
    }),
    { requestId: reqId, operation: 'INSERT' }
  );
  assert.equal(fkInsert.status, 422);
  assertStrictMinimalEnvelope(fkInsert.body, 'INVALID_REFERENCE', false, reqId);

  const fkDelete = mapErrorToHttpEnvelope(
    makePgError('23503', {
      detail: 'Key (id)=(ten_1) is still referenced from table "shifts".',
    }),
    { requestId: reqId, operation: 'DELETE' }
  );
  assert.equal(fkDelete.status, 409);
  assertStrictMinimalEnvelope(fkDelete.body, 'FOREIGN_KEY_CONFLICT', false, reqId);

  const notNull = mapErrorToHttpEnvelope(makePgError('23502'), { requestId: reqId });
  assert.equal(notNull.status, 422);
  assertStrictMinimalEnvelope(notNull.body, 'MISSING_REQUIRED_FIELD', false, reqId);

  const checkConstraint = mapErrorToHttpEnvelope(makePgError('23514'), { requestId: reqId });
  assert.equal(checkConstraint.status, 422);
  assertStrictMinimalEnvelope(checkConstraint.body, 'CHECK_CONSTRAINT_VIOLATION', false, reqId);

  const badSyntax = mapErrorToHttpEnvelope(makePgError('22P02'), { requestId: reqId });
  assert.equal(badSyntax.status, 400);
  assertStrictMinimalEnvelope(badSyntax.body, 'INVALID_INPUT_FORMAT', false, reqId);

  const rlsDenied = mapErrorToHttpEnvelope(makePgError('42501'), { requestId: reqId });
  assert.equal(rlsDenied.status, 403);
  assertStrictMinimalEnvelope(rlsDenied.body, 'FORBIDDEN_ACCESS', false, reqId);

  const serConflict = mapErrorToHttpEnvelope(makePgError('40001'), { requestId: reqId });
  assert.equal(serConflict.status, 409);
  assert.equal(serConflict.headers['Retry-After'], '1');
  assertStrictMinimalEnvelope(serConflict.body, 'SERIALIZATION_CONFLICT', true, reqId);

  const deadlock = mapErrorToHttpEnvelope(makePgError('40P01'), { requestId: reqId });
  assert.equal(deadlock.status, 409);
  assert.equal(deadlock.headers['Retry-After'], '1');
  assertStrictMinimalEnvelope(deadlock.body, 'DEADLOCK_CONFLICT', true, reqId);

  const stmtTimeout = mapErrorToHttpEnvelope(makePgError('57014'), { requestId: reqId });
  assert.equal(stmtTimeout.status, 503);
  assert.equal(stmtTimeout.headers['Retry-After'], '1');
  assertStrictMinimalEnvelope(stmtTimeout.body, 'QUERY_TIMEOUT', true, reqId);
});

test('02. Maps ApiDomainError and structural domain errors without leaking internal messages, stacks, or SQL', () => {
  const domainErr = new ApiDomainError({
    status: 409,
    code: 'DUPLICATE_UTR',
    message: 'Internal debug: atithi_v14.payout_ledger UTR998877 token=secret_abc_123',
    cause: makePgError('23505'),
  });
  const mappedDomain = mapErrorToHttpEnvelope(domainErr, { requestId: 'req-domain-02' });
  assert.equal(mappedDomain.status, 409);
  assertStrictMinimalEnvelope(mappedDomain.body, 'DUPLICATE_UTR', false, 'req-domain-02');
  assert.equal(JSON.stringify(mappedDomain).includes('secret_abc_123'), false);

  // Structural domain error matching Gm25PgRepositoryError / ProductApiError shape
  const structuralErr = Object.assign(
    new Error('Pool password super_secret_pg_pass rejected on SELECT * FROM atithi_v14.payout_ledger'),
    {
      status: 503,
      code: 'DB_UNCONFIGURED',
    }
  );
  const mappedStructural = mapErrorToHttpEnvelope(structuralErr, { requestId: 'req-domain-03' });
  assert.equal(mappedStructural.status, 503);
  assertStrictMinimalEnvelope(mappedStructural.body, 'DB_UNCONFIGURED', true, 'req-domain-03');
  assert.equal(JSON.stringify(mappedStructural).includes('super_secret_pg_pass'), false);
});

test('03. Wrapped SQLSTATE errors in cause chain resolve cleanly and cycle safely', () => {
  const rootPg = makePgError('40001');
  const wrapped = new Error('Transaction helper failed for INSERT INTO atithi_v14.payout_ledger', {
    cause: rootPg,
  });
  const mapped = mapErrorToHttpEnvelope(wrapped, { requestId: 'req-wrapped-01' });
  assert.equal(mapped.status, 409);
  assertStrictMinimalEnvelope(mapped.body, 'SERIALIZATION_CONFLICT', true, 'req-wrapped-01');

  // Cyclic cause must terminate safely as 500 INTERNAL_ERROR
  const cyclicA: { message: string; cause?: unknown } = { message: 'cyclic secret=xyz' };
  const cyclicB = { message: 'cyclic child', cause: cyclicA };
  cyclicA.cause = cyclicB;
  const cyclicMapped = mapErrorToHttpEnvelope(cyclicA, { requestId: 'req-cyclic-01' });
  assert.equal(cyclicMapped.status, 500);
  assertStrictMinimalEnvelope(cyclicMapped.body, 'INTERNAL_ERROR', false, 'req-cyclic-01');
});

test('04. Unknown runtime errors, Node FS/OS errors, unsafe status/code, and primitive throws fail closed to 500 INTERNAL_ERROR', () => {
  const unknownInputs: unknown[] = [
    new Error('FATAL: password authentication failed for user "postgres" secret=my_db_pw'),
    new TypeError('Cannot read properties of undefined (reading normalized_utr)'),
    Object.assign(new Error('ENOENT: /etc/secrets/key.pem'), { code: 'ENOENT' }),
    Object.assign(new Error('SQL injection leak attempt'), {
      status: 400,
      code: 'SELECT * FROM tenants',
    }),
    Object.assign(new Error('Disallowed 200 status'), { status: 200, code: 'FAKE_OK' }),
    'raw string secret_value_must_not_leak',
    null,
    undefined,
  ];

  for (const input of unknownInputs) {
    const mapped = mapErrorToHttpEnvelope(input, { requestId: 'req-fail-closed-04' });
    assert.equal(mapped.status, 500);
    assertStrictMinimalEnvelope(mapped.body, 'INTERNAL_ERROR', false, 'req-fail-closed-04');
    const serialized = JSON.stringify(mapped);
    assert.equal(serialized.includes('my_db_pw'), false);
    assert.equal(serialized.includes('/etc/secrets/key.pem'), false);
    assert.equal(serialized.includes('secret_value_must_not_leak'), false);
  }
});

test('05. Rejects CRLF / unsafe X-Request-Id values and writes hardened HTTP JSON response', async () => {
  const injectedId = resolveSafeRequestId('req-12345678\r\nSet-Cookie: admin=1');
  assert.match(injectedId, /^req_[0-9a-f]{24}$/);
  assert.equal(injectedId.includes('\r'), false);

  const server = http.createServer((req, res) => {
    writeApiErrorResponse(res, makePgError('42501'), {
      requestId: req.headers['x-request-id'],
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const addr = server.address();
    assert.equal(typeof addr, 'object');
    assert.notEqual(addr, null);
    const port = (addr as { port: number }).port;

    const response = await fetch(`http://127.0.0.1:${port}/test`, {
      headers: { 'X-Request-Id': 'req-http-wire-05' },
    });

    assert.equal(response.status, 403);
    assert.equal(response.headers.get('x-request-id'), 'req-http-wire-05');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');

    const json = (await response.json()) as unknown;
    assertStrictMinimalEnvelope(json, 'FORBIDDEN_ACCESS', false, 'req-http-wire-05');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
