import test from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  BoundedLatencyHistogram,
  DEFAULT_HISTOGRAM_MAX_SIZE,
  DEFAULT_SLA_P95_THRESHOLD_MS,
  Gm25ObservabilityError,
  createGm25ObservabilityCollector,
  createGm25StructuredLogger,
  evaluateSlaP95,
  generateCorrelationId,
  handleGm25MetricsRequest,
  nearestRankIndex,
  resolveRequestCorrelationId,
  sanitizeObservabilityText,
  sanitizeObservabilityValue,
  validateCorrelationId,
} from './gm25/gm25Observability';

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 0;
  let body = '';
  const res = {
    headersSent: false,
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = String(value);
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    writeHead(status: number, extraHeaders?: Record<string, string>) {
      statusCode = status;
      if (extraHeaders) {
        for (const [k, v] of Object.entries(extraHeaders)) {
          headers[k.toLowerCase()] = String(v);
        }
      }
      res.headersSent = true;
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
    },
    _read() {
      return { statusCode, headers, body: body ? JSON.parse(body) : null, rawBody: body };
    },
  };
  return res;
}

test('01. generateCorrelationId produces valid CSPRNG UUID-prefixed correlation IDs with zero duplicates', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i += 1) {
    const id = generateCorrelationId();
    assert.match(id, /^req_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    assert.equal(validateCorrelationId(id).valid, true);
    seen.add(id);
  }
  assert.equal(seen.size, 200);
});

test('02. resolveRequestCorrelationId propagates valid incoming X-Request-Id deterministically', () => {
  const resolved = resolveRequestCorrelationId({
    'x-request-id': 'trace_gm25-shift-9001:step-1',
  });
  assert.equal(resolved.generated, false);
  assert.equal(resolved.correlationId, 'trace_gm25-shift-9001:step-1');

  const resolvedUpper = resolveRequestCorrelationId({
    'X-Request-Id': 'req-tenantA-000042',
  });
  assert.equal(resolvedUpper.generated, false);
  assert.equal(resolvedUpper.correlationId, 'req-tenantA-000042');
});

test('03. resolveRequestCorrelationId generates CSPRNG correlation ID when X-Request-Id header missing', () => {
  const a = resolveRequestCorrelationId({});
  const b = resolveRequestCorrelationId({ 'x-request-id': '' });
  assert.equal(a.generated, true);
  assert.equal(b.generated, true);
  assert.notEqual(a.correlationId, b.correlationId);
  assert.equal(validateCorrelationId(a.correlationId).valid, true);
});

test('04. CRLF, NUL, and URL-encoded CRLF header injection in X-Request-Id are rejected fail-closed', () => {
  const injections = [
    'req-valid-1234\r\nSet-Cookie: evil=1',
    'req-valid-1234\nX-Injected: true',
    'req-valid-1234\rX-Fake: bar',
    'req-valid-1234\0poison',
    'req-valid-1234%0d%0aSet-Cookie: pwn=1',
    'req-valid-1234%0Afoo',
  ];

  for (const payload of injections) {
    const check = validateCorrelationId(payload);
    assert.equal(check.valid, false);
    if (!check.valid) {
      assert.equal(check.code, 'CRLF_INJECTION_REJECTED');
    }
    assert.throws(
      () => resolveRequestCorrelationId({ 'x-request-id': payload }),
      (err: unknown) => err instanceof Gm25ObservabilityError && err.code === 'CRLF_INJECTION_REJECTED'
    );
  }
});

test('05. Duplicate array headers, whitespace-padded IDs, or logger CRLF correlationId reject fail-closed', () => {
  assert.throws(
    () => resolveRequestCorrelationId({ 'x-request-id': ['req-12345678', 'req-87654321'] }),
    (err: unknown) => err instanceof Gm25ObservabilityError && err.code === 'INVALID_CORRELATION_ID'
  );
  assert.throws(
    () => resolveRequestCorrelationId({ 'x-request-id': '  req-12345678  ' }),
    (err: unknown) => err instanceof Gm25ObservabilityError && err.code === 'INVALID_CORRELATION_ID'
  );
  assert.throws(
    () => createGm25StructuredLogger({ correlationId: 'req-abc\r\nfake-log' }),
    (err: unknown) => err instanceof Gm25ObservabilityError && err.code === 'CRLF_INJECTION_REJECTED'
  );
});

test('06. Structured JSON logger deterministically stamps parent/child correlationId across emitted JSON lines', () => {
  const lines: string[] = [];
  const parent = createGm25StructuredLogger({
    correlationId: 'req-root-correlation-01',
    nowMs: () => 1798718400000,
    sink: (jsonLine) => lines.push(jsonLine),
  });

  parent.info('SHIFT_OPEN', 'Shift initialized', { shiftId: 'SHF-01', workerFeePaise: 0n });
  const child = parent.withCorrelation('req-child-correlation-02');
  child.warn('OFFLINE_SYNC', 'Basement gateway sync delayed', { delayMs: 25 });

  assert.equal(lines.length, 2);
  const first = JSON.parse(lines[0]);
  const second = JSON.parse(lines[1]);
  assert.equal(first.correlationId, 'req-root-correlation-01');
  assert.equal(first.fields.workerFeePaise, '0');
  assert.equal(first.timestamp, '2026-12-31T12:00:00.000Z');
  assert.equal(second.correlationId, 'req-child-correlation-02');
  assert.equal(parent.correlationId, 'req-root-correlation-01');
});

test('07. Zero raw Indian mobile, Aadhaar, PAN, or email leaks in JSON logs or text', () => {
  const captured: string[] = [];
  const logger = createGm25StructuredLogger({
    correlationId: 'req-pii-audit-0001',
    nowMs: () => 1798718400000,
    sink: (line) => captured.push(line),
  });

  logger.info(
    'WORKER_CHECKIN',
    'Worker 9876543210 / +91 9123456789 Aadhaar 4321 8765 9012 (567812349012) PAN ABCDE1234F email ramesh.ops@hotel.example',
    {
      mobile: '9876543210',
      aadhaar: '4321-8765-9012',
      pan: 'ABCDE1234F',
      email: 'ops.lead@hotel.example',
      nested: {
        note: 'Backup contact +91-9988776655 and PAN ZZZPA9999Q',
      },
    }
  );

  assert.equal(captured.length, 1);
  const json = captured[0];
  assert.doesNotMatch(json, /9876543210|9123456789|9988776655/);
  assert.doesNotMatch(json, /4321[\s-]8765[\s-]9012|567812349012/);
  assert.doesNotMatch(json, /ABCDE1234F|ZZZPA9999Q/);
  assert.doesNotMatch(json, /hotel\.example/);
  assert.match(json, /\[REDACTED_PHONE\]/);
  assert.match(json, /\[REDACTED_AADHAAR\]/);
  assert.match(json, /\[REDACTED_PAN\]/);
  assert.match(json, /\[REDACTED_EMAIL\]/);
});

test('08. Zero raw decimal GPS and DMS GPS coordinates in emitted JSON logs', () => {
  const captured: string[] = [];
  const logger = createGm25StructuredLogger({
    correlationId: 'req-gps-audit-0001',
    sink: (line) => captured.push(line),
  });

  logger.warn(
    'GEOFENCE_AUDIT',
    'Decimal 12.9716, 77.5946 and labeled lat=19.0760 lng=72.8777 and DMS 28° 36\' 50" N, 77° 12\' 32" E and compact 17°41\'12.5"N 83°13\'06.6"E',
    {
      lat: 12.9716,
      lng: 77.5946,
      coords: '12.9716, 77.5946',
      dmsText: `28°36'50"N 77°12'32"E`,
    }
  );

  const json = captured[0];
  assert.doesNotMatch(json, /12\.9716|77\.5946|19\.0760|72\.8777/);
  assert.doesNotMatch(json, /28°|77°|17°41|83°13/);
  assert.match(json, /\[REDACTED_GPS\]/);
});

test('09. Zero Bearer, JWT, Cookie, Set-Cookie, webhook secret, or Postgres URI leaks in logs or Error stacks', () => {
  const captured: string[] = [];
  const logger = createGm25StructuredLogger({
    correlationId: 'req-secret-audit-0001',
    sink: (line) => captured.push(line),
  });

  const causeErr = new Error(
    'Connection failed postgres://ops_user:SuperSecretPass@db.internal:5432/atithi with Cookie: atithi_session=sess_secret_xyz999; Path=/'
  );
  const topErr = new Error(
    'Auth failure Authorization Bearer sk_' + 'live_TopSecretToken999 and eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' + 'eyJzdWIiOiJ1c2VyMSJ9.' + 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c whsec_test_secret_123456',
    { cause: causeErr }
  );

  logger.error('UPSTREAM_FAILURE', 'Request aborted', topErr, {
    authorization: 'Bearer abcdef123456789',
    'Set-Cookie': 'sessionid=ultra_secret_cookie_val; HttpOnly',
    webhookSecret: 'whsec_live_value_999',
  });

  const json = captured[0];
  assert.doesNotMatch(json, /TopSecretToken999|abcdef123456789/);
  assert.doesNotMatch(json, /eyJhbGciOi/);
  assert.doesNotMatch(json, /sess_secret_xyz999|ultra_secret_cookie_val/);
  assert.doesNotMatch(json, /SuperSecretPass|whsec_test_secret_123456|whsec_live_value_999/);
  assert.match(json, /\[REDACTED_TOKEN\]|\[REDACTED_SECRET\]/);
  assert.match(json, /\[REDACTED_COOKIE\]/);
});

test('10. Circular object and circular array references log cleanly without throwing RangeError', () => {
  const captured: string[] = [];
  const logger = createGm25StructuredLogger({
    correlationId: 'req-circular-0001',
    sink: (line) => captured.push(line),
  });

  const node: Record<string, unknown> = {
    label: 'contact ops@hotel.example',
  };
  node.self = node;
  const arr: unknown[] = ['9876543210'];
  arr.push(arr);
  node.list = arr;

  const rec = logger.info('CIRCULAR_TEST', 'Testing circular payload', node);
  assert.equal(captured.length, 1);
  const parsed = JSON.parse(captured[0]);
  assert.equal(parsed.fields.self, '[Circular]');
  assert.equal(parsed.fields.label, 'contact [REDACTED_EMAIL]');
  assert.equal(parsed.fields.list[0], '[REDACTED_PHONE]');
  assert.equal(parsed.fields.list[1], '[Circular]');
  assert.equal(rec.correlationId, 'req-circular-0001');
});

test('11. BoundedLatencyHistogram caps retained memory cleanly under 5,000 samples (ZERO unbounded growth)', () => {
  const maxSize = 256;
  const hist = new BoundedLatencyHistogram(maxSize);

  for (let i = 1; i <= 5000; i += 1) {
    hist.record((i % 90) + 1);
  }

  const snap = hist.getSnapshot();
  assert.equal(snap.maxSize, 256);
  assert.equal(snap.retainedSamples, 256);
  assert.equal(snap.totalRecorded, 5000);
  assert.equal(snap.evictedCount, 5000 - 256);
  assert.ok(snap.minMs >= 1 && snap.maxMs <= 90);
});

test('12. BoundedLatencyHistogram rejects invalid maxSize and NaN/Infinity/negative latency samples', () => {
  assert.throws(() => new BoundedLatencyHistogram(0), Gm25ObservabilityError);
  assert.throws(() => new BoundedLatencyHistogram(-10), Gm25ObservabilityError);
  assert.throws(() => new BoundedLatencyHistogram(1.5), Gm25ObservabilityError);

  const hist = new BoundedLatencyHistogram(16);
  assert.throws(() => hist.record(-1), Gm25ObservabilityError);
  assert.throws(() => hist.record(Number.NaN), Gm25ObservabilityError);
  assert.throws(() => hist.record(Number.POSITIVE_INFINITY), Gm25ObservabilityError);
  assert.equal(hist.getSnapshot().retainedSamples, 0);
});

test('13. Integer-safe nearest-rank p50 / p95 / p99 percentile math is exact across 1..100ms', () => {
  const hist = new BoundedLatencyHistogram(100);
  // Insert in reverse order to verify deterministic sorting before percentile lookup
  for (let ms = 100; ms >= 1; ms -= 1) {
    hist.record(ms);
  }

  const snap = hist.getSnapshot();
  assert.equal(snap.retainedSamples, 100);
  assert.equal(snap.minMs, 1);
  assert.equal(snap.p50Ms, 50);
  assert.equal(snap.p95Ms, 95);
  assert.equal(snap.p99Ms, 99);
  assert.equal(snap.maxMs, 100);

  // Verify integer rank helper boundaries without float drift
  assert.equal(nearestRankIndex(20, 95), 18); // ceil(19) - 1 = 18 -> 19th sample
  assert.equal(nearestRankIndex(100, 95), 94);
  assert.equal(nearestRankIndex(1, 99), 0);
});

test('14. SLA breach detector stays OK when p95 <= 100ms (including exact 100ms boundary)', () => {
  const logs: string[] = [];
  const collector = createGm25ObservabilityCollector({
    maxHistogramSize: 100,
    logger: createGm25StructuredLogger({
      correlationId: 'req-sla-ok-0001',
      sink: (line) => logs.push(line),
    }),
  });

  for (let i = 0; i < 100; i += 1) {
    const sla = collector.recordObservation({
      route: '/api/v1/public/demo-requests',
      statusCode: 201,
      latencyMs: 100,
    });
    assert.equal(sla.slaBreached, false);
    assert.equal(sla.severity, 'OK');
  }

  const finalSla = collector.evaluateCurrentSla();
  assert.equal(finalSla.observedP95Ms, 100);
  assert.equal(finalSla.breachDeltaMs, 0);
  assert.equal(logs.length, 0);
});

test('15. SLA breach detector emits structured warning metadata when p95 > 100ms', () => {
  const emitted: Array<{ level: string; event: string; fields?: Record<string, unknown> }> = [];
  const logger = createGm25StructuredLogger({
    correlationId: 'req-sla-breach-0001',
    sink: (line) => emitted.push(JSON.parse(line)),
  });

  const collector = createGm25ObservabilityCollector({
    maxHistogramSize: 20,
    slaP95ThresholdMs: DEFAULT_SLA_P95_THRESHOLD_MS,
    logger,
  });

  for (let i = 0; i < 18; i += 1) {
    collector.recordObservation({
      route: '/api/v1/webhooks/razorpayx-settlement',
      statusCode: 200,
      latencyMs: 40,
      correlationId: 'req-sub-normal-001',
    });
  }

  // Two slow requests push p95 (rank 19 of 20) to 145ms > 100ms
  collector.recordObservation({
    route: '/api/v1/webhooks/razorpayx-settlement',
    statusCode: 200,
    latencyMs: 145,
    correlationId: 'req-sub-slow-0019',
  });
  const sla = collector.recordObservation({
    route: '/api/v1/webhooks/razorpayx-settlement',
    statusCode: 503,
    latencyMs: 210,
    correlationId: 'req-sub-slow-0020',
  });

  assert.equal(sla.slaBreached, true);
  assert.equal(sla.severity, 'WARN_SLA_P95_BREACH');
  assert.equal(sla.thresholdMs, 100);
  assert.equal(sla.observedP95Ms, 145);
  assert.equal(sla.breachDeltaMs, 45);
  assert.ok(emitted.length >= 1);
  const lastLog = emitted[emitted.length - 1];
  assert.equal(lastLog.level, 'warn');
  assert.equal(lastLog.event, 'GM25_SLA_P95_BREACH');
  assert.equal(lastLog.fields?.severity, 'WARN_SLA_P95_BREACH');
  assert.equal(lastLog.fields?.observedP95Ms, 145);
  assert.equal(lastLog.fields?.breachDeltaMs, 45);
});

test('16. Metrics snapshot builder returns frozen deterministic JSON with exact counts and zero PII/secrets', () => {
  const fixedNow = () => 1798718400000;
  const collector = createGm25ObservabilityCollector({
    service: 'atithiops-gm25-prod',
    maxHistogramSize: 200,
    nowMs: fixedNow,
  });

  // Deliberately include dirty PII/secret tokens in a route query/path label to verify sanitization
  collector.recordObservation({
    route: '/api/v1/shifts/9876543210?token=Bearer+eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJhIjoxfQ.abcdef12345&email=ops@hotel.example',
    statusCode: 200,
    latencyMs: 22,
  });
  collector.recordObservation({
    route: '/api/v1/public/support-tickets',
    statusCode: 422,
    latencyMs: 35,
  });
  collector.recordObservation({
    route: '/api/v1/webhooks/razorpayx-settlement',
    statusCode: 503,
    latencyMs: 48,
  });

  const snap1 = collector.buildMetricsSnapshot();
  const snap2 = collector.buildMetricsSnapshot();
  const json1 = JSON.stringify(snap1);
  const json2 = JSON.stringify(snap2);

  assert.equal(json1, json2);
  assert.equal(Object.isFrozen(snap1), true);
  assert.equal(Object.isFrozen(snap1.requests), true);
  assert.equal(Object.isFrozen(snap1.histogram), true);
  assert.equal(Object.isFrozen(snap1.sla), true);
  assert.equal(snap1.readOnly, true);
  assert.equal(snap1.endpoint, '/api/v1/gm25/metrics');
  assert.equal(snap1.requests.total, 3);
  assert.equal(snap1.requests.ok2xx, 1);
  assert.equal(snap1.requests.clientError4xx, 1);
  assert.equal(snap1.requests.serverError5xx, 1);
  assert.doesNotMatch(json1, /9876543210|eyJhbGciOi|hotel\.example|abcdef12345|whsec_/);
});

test('17. Route bucket cardinality cap prevents attacker-driven URL path memory exhaustion', () => {
  const collector = createGm25ObservabilityCollector({
    maxRouteBuckets: 4,
    maxHistogramSize: 16,
  });

  for (let i = 0; i < 200; i += 1) {
    collector.recordObservation({
      route: `/api/v1/unknown-probe-${i}`,
      statusCode: 404,
      latencyMs: 12,
    });
  }

  const snap = collector.buildMetricsSnapshot();
  assert.equal(snap.routes.length, 5); // 4 distinct + 1 OTHER bucket
  const other = snap.routes.find((r) => r.route === 'OTHER');
  assert.ok(other);
  assert.equal(other.requests, 196);
});

test('18. handleGm25MetricsRequest serves GET 200 with X-Request-Id, Cache-Control: no-store, and rejects CRLF/non-GET', () => {
  const collector = createGm25ObservabilityCollector({ nowMs: () => 1798718400000 });
  collector.recordObservation({ route: '/api/v1/health', statusCode: 200, latencyMs: 15 });

  // Valid GET with incoming X-Request-Id
  const resOk = createMockRes();
  const matchedOk = handleGm25MetricsRequest(
    {
      method: 'GET',
      url: '/api/v1/gm25/metrics',
      headers: { 'x-request-id': 'req-metrics-client-01' },
    } as Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
    resOk as unknown as ServerResponse,
    collector
  );
  assert.equal(matchedOk, true);
  const outOk = resOk._read();
  assert.equal(outOk.statusCode, 200);
  assert.equal(outOk.headers['x-request-id'], 'req-metrics-client-01');
  assert.equal(outOk.headers['cache-control'], 'no-store');
  assert.equal(outOk.body.endpoint, '/api/v1/gm25/metrics');
  assert.equal(outOk.body.requests.total, 1);

  // POST rejected 405 METHOD_NOT_ALLOWED (read-only)
  const resPost = createMockRes();
  handleGm25MetricsRequest(
    { method: 'POST', url: '/api/v1/gm25/metrics', headers: {} } as Pick<
      IncomingMessage,
      'method' | 'url' | 'headers'
    >,
    resPost as unknown as ServerResponse,
    collector
  );
  assert.equal(resPost._read().statusCode, 405);
  assert.equal(resPost._read().body.error, 'METHOD_NOT_ALLOWED');

  // CRLF injection header rejected 400 CRLF_INJECTION_REJECTED and never echoed
  const resCrlf = createMockRes();
  handleGm25MetricsRequest(
    {
      method: 'GET',
      url: '/api/v1/gm25/metrics',
      headers: { 'x-request-id': 'req-bad\r\nX-Evil: 1' },
    } as Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
    resCrlf as unknown as ServerResponse,
    collector
  );
  assert.equal(resCrlf._read().statusCode, 400);
  assert.equal(resCrlf._read().body.error, 'CRLF_INJECTION_REJECTED');
  assert.equal(resCrlf._read().headers['x-request-id'], undefined);

  // Unmatched path returns false
  const resOther = createMockRes();
  const matchedOther = handleGm25MetricsRequest(
    { method: 'GET', url: '/api/v1/public/demo-requests', headers: {} } as Pick<
      IncomingMessage,
      'method' | 'url' | 'headers'
    >,
    resOther as unknown as ServerResponse,
    collector
  );
  assert.equal(matchedOther, false);
});

test('19. sanitizeObservabilityText and sanitizeObservabilityValue handle empty/non-string/primitive/default constants cleanly', () => {
  assert.equal(DEFAULT_HISTOGRAM_MAX_SIZE, 1024);
  assert.equal(DEFAULT_SLA_P95_THRESHOLD_MS, 100);
  assert.equal(sanitizeObservabilityText(''), '');
  assert.equal(sanitizeObservabilityValue(null), null);
  assert.equal(sanitizeObservabilityValue(42n), '42');
  assert.equal(
    sanitizeObservabilityText('secret=rzp_' + 'live_987654abc and AI' + 'zaSyDummyTestKey1234567890'),
    'secret=[REDACTED_SECRET] and [REDACTED_SECRET]'
  );
});

test('20. Eviction shifts distribution accurately so old latency spikes drop out after ring buffer wraps', () => {
  const hist = new BoundedLatencyHistogram(20);
  // First 20 slow samples spike p95 = 250ms
  for (let i = 0; i < 20; i += 1) {
    hist.record(250);
  }
  assert.equal(evaluateSlaP95(hist.getSnapshot()).slaBreached, true);

  // 20 fast samples wrap and completely evict all old 250ms spikes
  for (let i = 0; i < 20; i += 1) {
    hist.record(18);
  }
  const snap = hist.getSnapshot();
  assert.equal(snap.retainedSamples, 20);
  assert.equal(snap.evictedCount, 20);
  assert.equal(snap.p95Ms, 18);
  assert.equal(evaluateSlaP95(snap).slaBreached, false);
});
