import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  Gm25SignedReceiptError,
  InMemoryHistoricalUtrIndex,
  PgHistoricalUtrIndex,
  SIGNING_SECRET_UNCONFIGURED_CODE,
  canonicalJsonStringify,
  loadReceiptKeyRingFromEnv,
  normalizeTenantUtrKey,
  signReceipt,
  verifyReceiptSignature,
} from './gm25/gm25SignedReceiptAndUtrGuard';

const SECRET_V1 = 'gm25-prod-signing-secret-v1-alpha-99812';
const SECRET_V2 = 'gm25-prod-signing-secret-v2-bravo-77451';

test('01. Valid sign & verify round-trip preserves sorted keys and BigInt paise above MAX_SAFE_INTEGER', () => {
  const keyRing = { 'gm25-v1': SECRET_V1 };
  const payloadA = {
    zetaField: 'ok',
    workerFeePaise: 0n,
    alphaTotals: {
      settledPaise: 104_483_511_354_995_600n,
      cgstPaise: 8_106_479_329_266_900n,
    },
  };
  // Same keys in opposite insertion order must produce identical canonical JSON and identical signature
  const payloadB = {
    alphaTotals: {
      cgstPaise: 8_106_479_329_266_900n,
      settledPaise: 104_483_511_354_995_600n,
    },
    workerFeePaise: 0n,
    zetaField: 'ok',
  };

  assert.equal(canonicalJsonStringify(payloadA), canonicalJsonStringify(payloadB));

  const envA = signReceipt(payloadA, keyRing, 'gm25-v1', {
    signedAtIso: '2026-12-31T12:00:00.000Z',
  });
  const envB = signReceipt(payloadB, keyRing, 'gm25-v1', {
    signedAtIso: '2026-12-31T12:00:00.000Z',
  });

  assert.equal(envA.algorithm, 'HMAC-SHA256');
  assert.equal(envA.keyId, 'gm25-v1');
  assert.equal(envA.signatureHex, envB.signatureHex);
  assert.equal(
    (envA.payload.alphaTotals as Record<string, string>).settledPaise,
    '104483511354995600'
  );
  assert.equal(envA.payload.workerFeePaise, '0');

  // Round-trip through JSON.parse(JSON.stringify(...))
  const wireParsed = JSON.parse(JSON.stringify(envA));
  const verified = verifyReceiptSignature(wireParsed, keyRing);
  assert.equal(verified.valid, true);
  if (verified.valid) {
    assert.equal(verified.keyId, 'gm25-v1');
    assert.equal(verified.algorithm, 'HMAC-SHA256');
  }
});

test('02. Single-character payload tamper (e.g., 1 paisa or status char) fails verification', () => {
  const keyRing = { 'gm25-v1': SECRET_V1 };
  const envelope = signReceipt(
    {
      settlementId: 'stl_01',
      netPayablePaise: 116_000n,
      status: 'MATCH',
    },
    keyRing,
    'gm25-v1',
    { signedAtIso: '2026-12-31T12:00:00.000Z' }
  );

  const tampered = {
    ...envelope,
    payload: {
      ...envelope.payload,
      netPayablePaise: '116001',
    },
  };

  const result = verifyReceiptSignature(tampered, keyRing);
  assert.equal(result.valid, false);
  if (!result.valid) {
    assert.equal(result.status, 403);
    assert.equal(result.code, 'INVALID_SIGNATURE');
  }
});

test('03. Metadata tampering (keyId or signedAtIso changed) fails verification due to domain preimage binding', () => {
  const keyRing = { 'gm25-v1': SECRET_V1, 'gm25-v2': SECRET_V2 };
  const envelope = signReceipt({ ok: true }, keyRing, 'gm25-v1', {
    signedAtIso: '2026-12-31T12:00:00.000Z',
  });

  const alteredTimestamp = verifyReceiptSignature(
    { ...envelope, signedAtIso: '2026-12-31T12:00:01.000Z' },
    keyRing
  );
  assert.equal(alteredTimestamp.valid, false);

  const alteredKeyId = verifyReceiptSignature({ ...envelope, keyId: 'gm25-v2' }, keyRing);
  assert.equal(alteredKeyId.valid, false);
});

test('04. Truncated, oversized, wrong-length, empty, and non-hex signatures fail safely without RangeError', () => {
  const keyRing = { 'gm25-v1': SECRET_V1 };
  const envelope = signReceipt({ settlementId: 'stl_sig_check' }, keyRing, 'gm25-v1');

  const flipped =
    (envelope.signatureHex[0] === '0' ? '1' : '0') + envelope.signatureHex.slice(1);

  for (const badSig of [
    '',
    'abcd',
    envelope.signatureHex.slice(0, 62),
    `${envelope.signatureHex}deadbeef`,
    'z'.repeat(64),
    `${envelope.signatureHex.slice(0, 63)}g`,
    flipped,
  ]) {
    const res = verifyReceiptSignature({ ...envelope, signatureHex: badSig }, keyRing);
    assert.equal(res.valid, false);
    if (!res.valid) {
      assert.equal(res.code, 'INVALID_SIGNATURE');
    }
  }
});

test('05. Key rotation: receipts signed under old keyId still verify after activeKeyId rotates', () => {
  const initialRing = {
    activeKeyId: 'gm25-v1',
    keys: {
      'gm25-v1': { secret: SECRET_V1, status: 'ACTIVE' as const },
    },
  };
  const oldReceipt = signReceipt({ batch: '2026-12-30', amountPaise: 500_000n }, initialRing, 'gm25-v1');

  const rotatedRing = {
    activeKeyId: 'gm25-v2',
    keys: {
      'gm25-v1': { secret: SECRET_V1, status: 'VERIFY_ONLY' as const },
      'gm25-v2': { secret: SECRET_V2, status: 'ACTIVE' as const },
    },
  };

  // Old receipt still verifies cleanly
  const oldVerify = verifyReceiptSignature(oldReceipt, rotatedRing);
  assert.equal(oldVerify.valid, true);
  if (oldVerify.valid) {
    assert.equal(oldVerify.keyStatus, 'VERIFY_ONLY');
  }

  // Signing with retired VERIFY_ONLY key fails closed; new receipts sign with activeKeyId v2
  assert.throws(
    () => signReceipt({ batch: '2026-12-31' }, rotatedRing, 'gm25-v1'),
    (err: unknown) => err instanceof Gm25SignedReceiptError && err.code === SIGNING_SECRET_UNCONFIGURED_CODE
  );

  const newReceipt = signReceipt({ batch: '2026-12-31', amountPaise: 700_000n }, rotatedRing, 'gm25-v2');
  const newVerify = verifyReceiptSignature(newReceipt, rotatedRing);
  assert.equal(newVerify.valid, true);
});

test('06. Unknown and explicitly revoked keyIds fail closed on verification', () => {
  const ringWithV1 = { 'gm25-v1': SECRET_V1 };
  const envelope = signReceipt({ invoiceId: 'inv_rev_1' }, ringWithV1, 'gm25-v1');

  // Unknown keyId (key removed from ring)
  const unknownCheck = verifyReceiptSignature(envelope, { 'gm25-v2': SECRET_V2 });
  assert.equal(unknownCheck.valid, false);
  if (!unknownCheck.valid) {
    assert.equal(unknownCheck.code, 'UNKNOWN_KEY_ID');
    assert.equal(unknownCheck.status, 403);
  }

  // Explicitly revoked status
  const revokedStatusCheck = verifyReceiptSignature(envelope, {
    keys: {
      'gm25-v1': { secret: SECRET_V1, status: 'REVOKED' },
      'gm25-v2': { secret: SECRET_V2, status: 'ACTIVE' },
    },
  });
  assert.equal(revokedStatusCheck.valid, false);
  if (!revokedStatusCheck.valid) {
    assert.equal(revokedStatusCheck.code, 'KEY_ID_REVOKED');
  }

  // Revoked via revokedKeyIds list
  const revokedListCheck = verifyReceiptSignature(envelope, {
    keys: { 'gm25-v1': SECRET_V1 },
    revokedKeyIds: ['gm25-v1'],
  });
  assert.equal(revokedListCheck.valid, false);
  if (!revokedListCheck.valid) {
    assert.equal(revokedListCheck.code, 'KEY_ID_REVOKED');
  }
});

test('07. Missing, empty, short, or low-entropy signing secret returns 503 SIGNING_SECRET_UNCONFIGURED', () => {
  assert.throws(
    () => loadReceiptKeyRingFromEnv({ NODE_ENV: 'production' }),
    (err: unknown) =>
      err instanceof Gm25SignedReceiptError &&
      err.status === 503 &&
      err.code === SIGNING_SECRET_UNCONFIGURED_CODE
  );

  for (const badRing of [
    {},
    { 'gm25-v1': '' },
    { 'gm25-v1': '    ' },
    { 'gm25-v1': 'too-short' },
    { 'gm25-v1': 'aaaaaaaaaaaaaaaaaaaa' },
  ]) {
    assert.throws(
      () => signReceipt({ ok: true }, badRing, 'gm25-v1'),
      (err: unknown) =>
        err instanceof Gm25SignedReceiptError &&
        err.status === 503 &&
        err.code === SIGNING_SECRET_UNCONFIGURED_CODE
    );
  }
});

test('08. loadReceiptKeyRingFromEnv loads active + retired keys from env without any hardcoded secrets', () => {
  const ring = loadReceiptKeyRingFromEnv({
    NODE_ENV: 'production',
    GM25_RECEIPT_ACTIVE_KEY_ID: 'gm25-v2',
    GM25_RECEIPT_SIGNING_SECRET: SECRET_V2,
    GM25_RECEIPT_RETIRED_KEYS_JSON: JSON.stringify({ 'gm25-v1': SECRET_V1 }),
  });

  const envV1 = signReceipt({ msg: 'legacy' }, { 'gm25-v1': SECRET_V1 }, 'gm25-v1');
  const envV2 = signReceipt({ msg: 'current' }, ring, ring.activeKeyId!);
  assert.equal(verifyReceiptSignature(envV1, ring).valid, true);
  assert.equal(verifyReceiptSignature(envV2, ring).valid, true);
});

test('09. Signed envelopes never leak signing secrets or raw PII (Aadhaar/PAN/mobile/GPS/Bearer)', () => {
  const keyRing = { 'gm25-v1': SECRET_V1 };
  const envelope = signReceipt(
    {
      settlementId: 'stl_clean_01',
      contactNote: 'Worker 9876543210 Aadhaar 4321 8765 9012 PAN ABCDE1234F GPS 12.9716, 77.5946',
      authHeader: 'Bearer ultra_secret_token_999',
    },
    keyRing,
    'gm25-v1'
  );

  const json = JSON.stringify(envelope);
  assert.ok(!json.includes(SECRET_V1));
  assert.doesNotMatch(json, /9876543210|4321[\s-]8765[\s-]9012|ABCDE1234F|12\.9716|ultra_secret_token_999/);
  assert.equal(verifyReceiptSignature(envelope, keyRing).valid, true);
});

test('10. Cross-day HistoricalUtrIndex rejects same-tenant duplicate UTR across different businessDates', async () => {
  const utrIndex = new InMemoryHistoricalUtrIndex();

  const day1 = await utrIndex.recordUtr({
    tenantId: 'ten_alpha_01',
    utrReference: 'utr_axis_2026_1001',
    settlementId: 'stl_day1_001',
    businessDate: '2026-12-30',
  });
  assert.equal(day1.ok, true);

  // Day 2 replay with whitespace & uppercase variations MUST return explicit DUPLICATE_UTR 409
  const day2 = await utrIndex.recordUtr({
    tenantId: 'ten_alpha_01',
    utrReference: '  UTR_AXIS_2026_1001  ',
    settlementId: 'stl_day2_099',
    businessDate: '2026-12-31',
  });
  assert.equal(day2.ok, false);
  if (!day2.ok) {
    assert.equal(day2.status, 409);
    assert.equal(day2.code, 'DUPLICATE_UTR');
    assert.equal(day2.existingRecord.settlementId, 'stl_day1_001');
    assert.equal(day2.existingRecord.businessDate, '2026-12-30');
    assert.equal(day2.existingRecord.normalizedUtr, 'UTR_AXIS_2026_1001');
  }

  assert.equal(await utrIndex.hasUtr('ten_alpha_01', ' utr_axis_2026_1001 '), true);
});

test('11. Same UTR across different tenants remains strictly isolated (no cross-tenant collision or leakage)', async () => {
  const utrIndex = new InMemoryHistoricalUtrIndex();

  const resA = await utrIndex.recordUtr({
    tenantId: 'ten_alpha_01',
    utrReference: 'UTR_SHARED_2026_55',
    settlementId: 'stl_tenant_a_01',
    businessDate: '2026-12-30',
  });
  const resB = await utrIndex.recordUtr({
    tenantId: 'ten_beta_02',
    utrReference: '  utr_shared_2026_55 ',
    settlementId: 'stl_tenant_b_01',
    businessDate: '2026-12-30',
  });

  assert.equal(resA.ok, true);
  assert.equal(resB.ok, true);
  const recA = await utrIndex.getUtr('ten_alpha_01', 'UTR_SHARED_2026_55');
  const recB = await utrIndex.getUtr('ten_beta_02', 'UTR_SHARED_2026_55');
  assert.equal(recA?.settlementId, 'stl_tenant_a_01');
  assert.equal(recB?.settlementId, 'stl_tenant_b_01');
});

test('12. Empty, whitespace-only, or malformed UTR and tenantId reject fail-closed', async () => {
  const utrIndex = new InMemoryHistoricalUtrIndex();

  for (const badUtr of ['', '   ', 'ab', 'UTR WITH SPACE', 'UTR*;DROP', 'UTR\r\n']) {
    assert.throws(
      () => normalizeTenantUtrKey({ tenantId: 'ten_alpha_01', utrReference: badUtr }),
      (err: unknown) => err instanceof Gm25SignedReceiptError && err.code === 'INVALID_UTR_REFERENCE'
    );
    await assert.rejects(
      () =>
        utrIndex.recordUtr({
          tenantId: 'ten_alpha_01',
          utrReference: badUtr,
          settlementId: 'stl_01',
          businessDate: '2026-12-30',
        }),
      (err: unknown) => err instanceof Gm25SignedReceiptError && err.code === 'INVALID_UTR_REFERENCE'
    );
  }

  for (const badTenant of ['', '   ', 'ab', 'tenant with space', 'ten*']) {
    assert.throws(
      () => normalizeTenantUtrKey({ tenantId: badTenant, utrReference: 'UTR_OK_1001' }),
      (err: unknown) => err instanceof Gm25SignedReceiptError && err.code === 'INVALID_TENANT_ID'
    );
  }
});

test('13. PgHistoricalUtrIndex enforces parameterized $1..$5 SQL and fails closed 503 DB_UNCONFIGURED when pool absent', async () => {
  const unconfigured = new PgHistoricalUtrIndex(null);
  await assert.rejects(
    () => unconfigured.hasUtr('ten_alpha_01', 'UTR_PG_01'),
    (err: unknown) => err instanceof Gm25SignedReceiptError && err.status === 503 && err.code === 'DB_UNCONFIGURED'
  );

  const queries: Array<{ text: string; values?: readonly unknown[] }> = [];
  const store = new Map<string, Record<string, string>>();
  const fakePg = {
    async query<R = Record<string, unknown>>(text: string, values: readonly unknown[] = []) {
      queries.push({ text, values });
      assert.ok(!text.includes('${'));
      const key = `${values[0]}|${values[1]}`;
      if (text.startsWith('INSERT INTO')) {
        if (store.has(key)) {
          return { rows: [] as R[], rowCount: 0 };
        }
        const row = {
          tenant_id: String(values[0]),
          normalized_utr: String(values[1]),
          settlement_id: String(values[2]),
          business_date: String(values[3]),
          recorded_at_iso: String(values[4]),
        };
        store.set(key, row);
        return { rows: [row as unknown as R], rowCount: 1 };
      }
      const existing = store.get(key);
      return { rows: existing ? ([existing as unknown as R]) : ([] as R[]), rowCount: existing ? 1 : 0 };
    },
  };

  const pgIndex = new PgHistoricalUtrIndex(fakePg);
  const first = await pgIndex.recordUtr({
    tenantId: 'ten_alpha_01',
    utrReference: ' utr_pg_2026_01 ',
    settlementId: 'stl_pg_1',
    businessDate: '2026-12-30',
  });
  const second = await pgIndex.recordUtr({
    tenantId: 'ten_alpha_01',
    utrReference: 'UTR_PG_2026_01',
    settlementId: 'stl_pg_2',
    businessDate: '2026-12-31',
  });

  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  if (!second.ok) {
    assert.equal(second.code, 'DUPLICATE_UTR');
    assert.equal(second.existingRecord.settlementId, 'stl_pg_1');
  }
  assert.ok(queries.every((q) => q.text.includes('$1') && q.text.includes('$2')));
});

test('14. Malformed envelopes and non-finite numeric payloads fail closed safely', () => {
  const keyRing = { 'gm25-v1': SECRET_V1 };
  for (const badEnv of [null, undefined, 'str', [], {}, { algorithm: 'NONE' }]) {
    const check = verifyReceiptSignature(badEnv, keyRing);
    assert.equal(check.valid, false);
  }

  assert.throws(
    () => signReceipt({ brokenNumber: Number.NaN }, keyRing, 'gm25-v1'),
    (err: unknown) => err instanceof Gm25SignedReceiptError && err.code === 'INVALID_RECEIPT_PAYLOAD'
  );
});

test('15. Zero hardcoded secret literals exist in gm25SignedReceiptAndUtrGuard.ts', () => {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), 'server/gm25/gm25SignedReceiptAndUtrGuard.ts'),
    'utf8'
  );
  assert.doesNotMatch(source, /whsec_|rzp_live_|sk_live_|AIza[0-9A-Za-z_-]{20,}/);
  assert.match(source, /SIGNING_SECRET_UNCONFIGURED/);
  assert.match(source, /timingSafeEqual/);
});

test('16. Signed receipts and UTR records are deeply frozen against runtime mutation', async () => {
  const envelope = signReceipt({ nested: { totalPaise: 100n } }, { 'gm25-v1': SECRET_V1 }, 'gm25-v1');
  assert.equal(Object.isFrozen(envelope), true);
  assert.equal(Object.isFrozen(envelope.payload), true);
  assert.equal(Object.isFrozen(envelope.payload.nested), true);

  const utrIndex = new InMemoryHistoricalUtrIndex();
  const res = await utrIndex.recordUtr({
    tenantId: 'ten_alpha_01',
    utrReference: 'UTR_FREEZE_01',
    settlementId: 'stl_frz_1',
    businessDate: '2026-12-30',
  });
  assert.equal(Object.isFrozen(res), true);
  if (res.ok) {
    assert.equal(Object.isFrozen(res.record), true);
  }
});
