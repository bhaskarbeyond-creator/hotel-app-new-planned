import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  redactPiiForLog,
  scrubLogString,
  scrubStructuredLog,
} from './v4PiiLogScrubber.ts';

test('[DPDP-01] Redacts all 8 PII, secret, token, and exact GPS categories in free-form log strings', () => {
  const samplePan = `${'ABCDE'}${'1234F'}`;
  const sampleJwt =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
    'eyJzdWIiOiJ3cmstMSIsInJvbGUiOiJXT1JLRVIifQ.' +
    'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
  const sampleRzpKey = `${'rzp_live_'}${'99887766554433'}`;
  const sampleSkKey = `${'sk_live_'}${'supersecret987654'}`;

  const rawLine = [
    'aadhaar=1234 5678 9012',
    'aadhaar2=123456789012',
    `pan=${samplePan}`,
    'phone=+91 98765 43210',
    'altPhone=9876543210',
    'email=ops.lead@tajbanquets.example',
    'upi=ramesh.worker@okicici',
    `Authorization: Bearer ${sampleJwt}`,
    `rawJwt=${sampleJwt}`,
    `gateway=${sampleRzpKey}`,
    `provider=${sampleSkKey}`,
    'gps=17.385044, 78.486671',
    'dms=17°23\'06.2"N 78°29\'12.0"E',
  ].join(' | ');

  const cleaned = scrubLogString(rawLine);

  assert.equal(cleaned.includes('1234 5678 9012'), false);
  assert.equal(cleaned.includes('123456789012'), false);
  assert.equal(cleaned.includes(samplePan), false);
  assert.equal(cleaned.includes('98765 43210'), false);
  assert.equal(cleaned.includes('9876543210'), false);
  assert.equal(cleaned.includes('ops.lead@tajbanquets.example'), false);
  assert.equal(cleaned.includes('ramesh.worker@okicici'), false);
  assert.equal(cleaned.includes('SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'), false);
  assert.equal(cleaned.includes(sampleRzpKey), false);
  assert.equal(cleaned.includes(sampleSkKey), false);
  assert.equal(cleaned.includes('17.385044'), false);
  assert.equal(cleaned.includes('78.486671'), false);
  assert.equal(cleaned.includes('17°23\'06.2"N'), false);

  assert.equal(cleaned.includes('[REDACTED_AADHAAR]'), true);
  assert.equal(cleaned.includes('[REDACTED_PAN]'), true);
  assert.equal(cleaned.includes('[REDACTED_PHONE]'), true);
  assert.equal(cleaned.includes('[REDACTED_EMAIL]'), true);
  assert.equal(cleaned.includes('[REDACTED_UPI]'), true);
  assert.equal(cleaned.includes('[REDACTED_TOKEN]'), true);
  assert.equal(cleaned.includes('[REDACTED_API_KEY]'), true);
  assert.equal(cleaned.includes('[REDACTED_GPS]'), true);
});

test('[DPDP-02] Nested objects, arrays, Map/Set, and Error objects scrub keys & inline values completely', () => {
  const err = new Error(`Failed settlement for ramesh@ybl from 17.4412, 78.3911 with Bearer tok_abc123`);
  const synthGoogleKey = 'AIza' + 'SyDummySecretValue1234567890';
  const payload = {
    requestId: 'req-409',
    httpStatus: 503,
    headers: {
      authorization: 'Bearer ' + ['eyJhbGciOiJIUzI1NiJ9', 'eyJ1IjoxfQ', 'sig1234567890'].join('.'),
      'x-api-key': synthGoogleKey,
    },
    workerDetails: [
      {
        phone: '9876543210',
        email: 'captain@hotelgroup.in',
        upiId: 'captain.k@hdfcbank',
        coords: [19.07609, 72.877426],
        lat: 19.07609,
        lng: 72.877426,
      },
    ],
    auditNotes: new Map<string, unknown>([
      ['note', `Worker PAN ${'ABCDE'}${'9876Z'} verified; phone +91-9811122233`],
    ]),
    err,
  };

  const { scrubbed, stats } = scrubStructuredLog(payload);
  const serialized = JSON.stringify(scrubbed);

  assert.equal(serialized.includes('ramesh@ybl'), false);
  assert.equal(serialized.includes('17.4412'), false);
  assert.equal(serialized.includes('sig1234567890'), false);
  assert.equal(serialized.includes(synthGoogleKey), false);
  assert.equal(serialized.includes('9876543210'), false);
  assert.equal(serialized.includes('captain@hotelgroup.in'), false);
  assert.equal(serialized.includes('captain.k@hdfcbank'), false);
  assert.equal(serialized.includes('19.07609'), false);
  assert.equal(serialized.includes('72.877426'), false);
  assert.equal(serialized.includes(`${'ABCDE'}${'9876Z'}`), false);
  assert.equal(serialized.includes('9811122233'), false);
  assert.equal(stats.totalRedactions >= 10, true);
});

test('[DPDP-03] Handles circular object & array references safely without infinite recursion', () => {
  const root: Record<string, unknown> = {
    tenantId: '11111111-1111-4111-8111-111111111111',
    contact: 'priya@okaxis',
  };
  const nested: Record<string, unknown> = { parent: root, lat: 12.9716 };
  root.child = nested;
  const list: unknown[] = [root];
  list.push(list);
  root.list = list;

  const scrubbed = redactPiiForLog(root) as Record<string, unknown>;
  const serialized = JSON.stringify(scrubbed);

  assert.equal(serialized.includes('priya@okaxis'), false);
  assert.equal(serialized.includes('12.9716'), false);
  assert.equal(serialized.includes('[Circular]'), true);
  assert.equal(serialized.includes('11111111-1111-4111-8111-111111111111'), true);
});

test('[DPDP-04] Zero false positives on UUIDs, BigInt paise amounts, safe masked strings, and HTTP statuses', () => {
  const safePayload = {
    tenantId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
    bookingId: '98765432-1234-4123-8123-123456789012',
    httpStatus: 200,
    retryStatus: 409,
    bankAccountMasked: '****1234',
    aadhaarMasked: 'XXXX-XXXX-9012',
    uanMasked: '****9012',
    netPayablePaise: '900719925474099301',
    tenDigitPaise: '9876543210',
    twelveDigitPaise: '123456789012',
    bigIntTotalPaise: 900719925474099305n,
    summaryNote: 'Status 200 settled grossAmountPaise=9876543210 for ****1234',
    version: '14.78',
  };

  const { scrubbed, stats } = scrubStructuredLog(safePayload);
  const out = scrubbed as Record<string, unknown>;

  assert.equal(stats.totalRedactions, 0);
  assert.equal(out.tenantId, safePayload.tenantId);
  assert.equal(out.bookingId, safePayload.bookingId);
  assert.equal(out.httpStatus, 200);
  assert.equal(out.retryStatus, 409);
  assert.equal(out.bankAccountMasked, '****1234');
  assert.equal(out.aadhaarMasked, 'XXXX-XXXX-9012');
  assert.equal(out.uanMasked, '****9012');
  assert.equal(out.netPayablePaise, '900719925474099301');
  assert.equal(out.tenDigitPaise, '9876543210');
  assert.equal(out.twelveDigitPaise, '123456789012');
  assert.equal(out.bigIntTotalPaise, '900719925474099305');
  assert.equal(out.summaryNote, safePayload.summaryNote);
  assert.equal(out.version, '14.78');
});

test('[DPDP-05] Key=value inline secrets, named lat/lng strings, and depth truncation work cleanly', () => {
  const inline = scrubLogString(
    'webhook failed keySecret="super_secret_val_99" lat=13.0827 lng=80.2707 status=503'
  );
  assert.equal(inline.includes('super_secret_val_99'), false);
  assert.equal(inline.includes('13.0827'), false);
  assert.equal(inline.includes('80.2707'), false);
  assert.equal(inline.includes('status=503'), true);

  const deep = { a: { b: { c: { d: { phone: '9876543210' } } } } };
  const truncated = redactPiiForLog(deep, { maxDepth: 2 }) as { a: { b: unknown } };
  assert.equal(truncated.a.b, '[MAX_DEPTH_TRUNCATED]');
});

test('[DPDP-06] Static hygiene gate: zero external deps, zero Number() on paise, zero CSS/DOM/src imports', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'server', 'v4PiiLogScrubber.ts'),
    'utf8'
  );
  assert.equal(/^import\s+/m.test(src), false);
  assert.equal(/\bNumber\s*\(/.test(src), false);
  assert.equal(/\bparseFloat\s*\(/.test(src), false);
  assert.equal(/dark:|bg-white|className/.test(src), false);
});

test('[DPDP-07] Compound secret key names (session_secret, csrf_secret, signing_secret) are redacted', () => {
  // Regression: the anchored exact-key classifier let compound secret key names leak their
  // high-entropy values unredacted, both as object keys and as inline key=value / JSON forms.
  const highEntropy = 'aB3xK9mQ7vL2wZ8nR4tY6uP1sD5fG0hJ';
  const otherHighEntropy = 'k9mQ7vL2wZ8nR4tY6uP1sD5fG0hJ3x';

  const structured = redactPiiForLog({
    session_secret: highEntropy,
    csrf_secret: otherHighEntropy,
    signing_secret: highEntropy,
    audit_hmac_secret: otherHighEntropy,
    webhook_secret: highEntropy,
    access_token: otherHighEntropy,
  }) as Record<string, unknown>;

  const serialized = JSON.stringify(structured);
  assert.equal(serialized.includes(highEntropy), false, 'session_secret/signing_secret/webhook_secret leaked');
  assert.equal(serialized.includes(otherHighEntropy), false, 'csrf_secret/audit_hmac_secret/access_token leaked');
  assert.equal(serialized.includes('[REDACTED_SECRET]'), true);

  // Inline key=value form (no word boundary before `secret` after `_`)
  const inline = scrubLogString(`csrf_secret=${otherHighEntropy} signing_secret=${highEntropy}`);
  assert.equal(inline.includes(otherHighEntropy), false);
  assert.equal(inline.includes(highEntropy), false);

  // JSON-serialized form (quote between key and colon)
  const jsonForm = scrubLogString(`{"session_secret":"${highEntropy}"}`);
  assert.equal(jsonForm.includes(highEntropy), false);
  assert.equal(jsonForm.includes('[REDACTED_API_KEY]'), true);

  // Exact-key behaviour is unchanged
  const exact = redactPiiForLog({ secret: highEntropy }) as Record<string, unknown>;
  assert.equal(JSON.stringify(exact).includes(highEntropy), false);
});
