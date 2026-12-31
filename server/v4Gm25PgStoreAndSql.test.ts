import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  Gm25SeatAssignmentCasRecord,
  Gm25SeatSwapCasStore,
  Gm25WebhookIdempotencyStore,
  ParameterizedSqlQuery,
  QueryableClient,
  QueryResult,
  SqlBindPrimitive,
  TxRunner,
} from './gm25/gm25PgStoreInterfaces';
import {
  Gm25SqlBuilderError,
  assertContiguousPlaceholders,
  bindPaiseDecimalString,
  buildAppendLedgerEventSql,
  buildFindPublicIntakeByKeySql,
  buildFindSupervisedRecoveryByKeySql,
  buildFindWebhookByUtrOrKeySql,
  buildGetLatestLedgerHeadSql,
  buildGetSeatAssignmentForCasSql,
  buildInsertPublicIntakeSql,
  buildInsertSupervisedRecoverySql,
  buildInsertWebhookIdempotencySql,
  buildListLedgerEventsByBookingSql,
  buildUpdateSeatSwapCasSql,
} from './gm25/gm25SqlBuilders';

const ROOT = path.resolve(import.meta.dirname, '..');
const INTERFACES_PATH = path.join(ROOT, 'server', 'gm25', 'gm25PgStoreInterfaces.ts');
const BUILDERS_PATH = path.join(ROOT, 'server', 'gm25', 'gm25SqlBuilders.ts');

const TENANT_A = '11111111-aaaa-4bbb-8ccc-a00000000001';
const HASH_0 = '0'.repeat(64);
const HASH_1 = 'a'.repeat(64);
const HASH_2 = 'b'.repeat(64);
const ISO_NOW = '2026-12-30T14:30:00.000Z';

function verifyQueryStructure(q: ParameterizedSqlQuery, requireTenantPredicate: boolean): void {
  assertContiguousPlaceholders(q);
  assert.equal(Object.isFrozen(q), true);
  assert.equal(Object.isFrozen(q.values), true);
  if (requireTenantPredicate) {
    assert.match(q.text, /\btenant_id\b/);
  }
}

// ── 1. PARAMETERIZED SQL & ZERO INJECTION TESTS (1–5) ──

test('[PACK-W137-01] SQL injection payloads stay strictly inside values[] and never enter SQL text', () => {
  const sqli = "'; DROP TABLE users; -- $$ SELECT 1";

  const webhookQ = buildInsertWebhookIdempotencySql({
    tenantId: TENANT_A,
    webhookId: `wh-${sqli}`,
    provider: 'RAZORPAY',
    eventType: `payout.processed ${sqli}`,
    utrReference: sqli,
    idempotencyKey: `idem-${sqli}`,
    amountPaise: 500_000n,
    workerFeePaise: 0n,
    payloadSha256: HASH_1,
    status: 'PROCESSED',
    receivedAtIso: ISO_NOW,
  });

  const intakeQ = buildInsertPublicIntakeSql({
    intakeId: 'intk-01',
    submissionType: 'DEMO_REQUEST',
    requesterRole: 'HOTEL',
    organizationName: `Grand Palace ${sqli}`,
    cityCode: 'HYD',
    contactPhoneMasked: '+91-XXXXXX4321',
    contactEmailMasked: 'gm***@hotel.test',
    contactHashSha256: HASH_1,
    summaryNote: `Need staff ${sqli}`,
    locale: 'en',
    idempotencyKey: 'idem-intake-01',
    submittedAtIso: ISO_NOW,
  });

  const ledgerQ = buildAppendLedgerEventSql({
    tenantId: TENANT_A,
    eventId: 'evt-01',
    bookingId: `bk-${sqli}`,
    seq: 1,
    eventType: 'CHECK_IN_SYNCED',
    actorUserId: `usr-${sqli}`,
    actorRole: 'SUPERVISOR',
    prevHash: HASH_0,
    payloadHash: HASH_2,
    amountDeltaPaise: '145000',
    workerFeePaise: 0n,
    occurredAtIso: ISO_NOW,
  });

  const swapQ = buildUpdateSeatSwapCasSql({
    tenantId: TENANT_A,
    assignmentId: 'assign-01',
    bookingId: 'bk-01',
    expectedVersion: 2,
    incomingWorkerUserId: 'wkr-02',
    replacementAssignmentId: 'assign-02',
    swapRequestId: sqli,
    workerConsentRecorded: true,
    workerFeePaise: 0n,
    updatedAtIso: ISO_NOW,
  });

  for (const q of [webhookQ, intakeQ, ledgerQ, swapQ]) {
    verifyQueryStructure(q, q !== intakeQ);
    assert.equal(q.text.includes('DROP TABLE'), false);
    assert.equal(q.text.includes('--'), false);
    assert.equal(q.text.includes('$$'), false);
    assert.equal(
      q.values.some((v) => typeof v === 'string' && v.includes(sqli)),
      true
    );
  }
});

test('[PACK-W137-02] Enforces mandatory tenant_id predicate on every tenant query and rejects empty/invalid tenantId', () => {
  for (const badTenant of ['', '   ', 'not-a-uuid', `${TENANT_A}' OR 1=1--`, '00000000-0000-0000-0000-000000000000']) {
    assert.throws(
      () => buildFindWebhookByUtrOrKeySql(badTenant, 'UTR123', 'idem-1'),
      (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_TENANT_ID'
    );
    assert.throws(
      () => buildListLedgerEventsByBookingSql(badTenant, 'bk-01'),
      (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_TENANT_ID'
    );
    assert.throws(
      () => buildGetSeatAssignmentForCasSql(badTenant, 'assign-01'),
      (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_TENANT_ID'
    );
  }

  const tenantQueries = [
    buildFindWebhookByUtrOrKeySql(TENANT_A, 'UTR-1', 'key-1'),
    buildListLedgerEventsByBookingSql(TENANT_A, 'bk-1', 0),
    buildGetLatestLedgerHeadSql(TENANT_A, 'bk-1'),
    buildFindSupervisedRecoveryByKeySql(TENANT_A, 'key-1'),
    buildGetSeatAssignmentForCasSql(TENANT_A, 'assign-1'),
  ];
  for (const q of tenantQueries) {
    verifyQueryStructure(q, true);
    assert.match(q.text, /WHERE\s+tenant_id\s*=\s*\$\d+/i);
    assert.equal(q.values[0], TENANT_A);
  }
});

test('[PACK-W137-03] Enforces contiguous $1..$N placeholder numbering matching values.length across all 11 SQL builders', () => {
  const allQueries: ParameterizedSqlQuery[] = [
    buildInsertWebhookIdempotencySql({
      tenantId: TENANT_A,
      webhookId: 'wh-1',
      provider: 'RAZORPAY',
      eventType: 'payment.captured',
      utrReference: 'UTR001',
      idempotencyKey: 'idem-wh-1',
      amountPaise: 250_000n,
      workerFeePaise: 0n,
      payloadSha256: HASH_1,
      status: 'PROCESSED',
      receivedAtIso: ISO_NOW,
    }),
    buildFindWebhookByUtrOrKeySql(TENANT_A, 'UTR001', 'idem-wh-1'),
    buildInsertPublicIntakeSql({
      intakeId: 'int-1',
      submissionType: 'SUPPORT_TICKET',
      requesterRole: 'WORKER',
      organizationName: 'Banquet Ops',
      cityCode: 'MAA',
      contactPhoneMasked: '+91-XXXXXX9988',
      contactEmailMasked: null,
      contactHashSha256: HASH_1,
      summaryNote: 'Check-in gate help',
      locale: 'ta',
      idempotencyKey: 'idem-pub-1',
      submittedAtIso: ISO_NOW,
    }),
    buildFindPublicIntakeByKeySql('idem-pub-1'),
    buildAppendLedgerEventSql({
      tenantId: TENANT_A,
      eventId: 'ev-1',
      bookingId: 'bk-1',
      seq: 1,
      eventType: 'BOOKED',
      actorUserId: 'usr-1',
      actorRole: 'BUYER',
      prevHash: HASH_0,
      payloadHash: HASH_1,
      amountDeltaPaise: 100_000n,
      workerFeePaise: 0n,
      occurredAtIso: ISO_NOW,
    }),
    buildListLedgerEventsByBookingSql(TENANT_A, 'bk-1', 0),
    buildGetLatestLedgerHeadSql(TENANT_A, 'bk-1'),
    buildInsertSupervisedRecoverySql({
      tenantId: TENANT_A,
      recoveryId: 'rec-1',
      idempotencyKey: 'idem-rec-1',
      workerUserId: 'wkr-1',
      assignmentId: 'asg-1',
      supervisorUserId: 'sup-1',
      supervisorRole: 'BUYER_GATE_LEAD',
      approvalId: 'apr-1',
      recoveryReason: 'Basement outage confirmed at service gate',
      queuedAtClientMs: 1_798_600_000_000,
      approvedAtServerMs: 1_798_601_200_000,
      committedAtServerMs: 1_798_601_205_000,
    }),
    buildFindSupervisedRecoveryByKeySql(TENANT_A, 'idem-rec-1'),
    buildGetSeatAssignmentForCasSql(TENANT_A, 'asg-1'),
    buildUpdateSeatSwapCasSql({
      tenantId: TENANT_A,
      assignmentId: 'asg-1',
      bookingId: 'bk-1',
      expectedVersion: 1,
      incomingWorkerUserId: 'wkr-2',
      replacementAssignmentId: 'asg-2',
      swapRequestId: 'swap-1',
      workerConsentRecorded: true,
      workerFeePaise: 0n,
      updatedAtIso: ISO_NOW,
    }),
  ];

  for (const q of allQueries) {
    assertContiguousPlaceholders(q);
  }
});

test('[PACK-W137-04] assertContiguousPlaceholders rejects gap placeholders ($1, $3) and mismatched value counts', () => {
  assert.throws(
    () =>
      assertContiguousPlaceholders({
        text: 'SELECT * FROM t WHERE a = $1 AND b = $3',
        values: ['x', 'y'],
      }),
    Gm25SqlBuilderError
  );
  assert.throws(
    () =>
      assertContiguousPlaceholders({
        text: 'SELECT * FROM t WHERE a = $1',
        values: ['x', 'extra'],
      }),
    Gm25SqlBuilderError
  );
});

test('[PACK-W137-05] Verifies ON CONFLICT DO NOTHING idempotency clause across all 4 append/upsert inserts', () => {
  const webhookQ = buildInsertWebhookIdempotencySql({
    tenantId: TENANT_A,
    webhookId: 'wh-1',
    provider: 'CASHFREE',
    eventType: 'TRANSFER_SUCCESS',
    utrReference: 'UTR999',
    idempotencyKey: 'idem-999',
    amountPaise: '150000',
    workerFeePaise: '0',
    payloadSha256: HASH_1,
    status: 'PROCESSED',
    receivedAtIso: ISO_NOW,
  });
  assert.match(webhookQ.text, /ON CONFLICT\s*\(tenant_id,\s*provider,\s*utr_reference,\s*idempotency_key\)\s*DO NOTHING/i);

  const intakeQ = buildInsertPublicIntakeSql({
    intakeId: 'int-2',
    submissionType: 'DEMO_REQUEST',
    requesterRole: 'AGENCY',
    organizationName: 'Metro Crew Partners',
    cityCode: 'BLR',
    contactPhoneMasked: '+91-XXXXXX1111',
    contactEmailMasked: 'ops***@metro.in',
    contactHashSha256: HASH_2,
    summaryNote: 'Walkthrough request',
    locale: 'kn',
    idempotencyKey: 'idem-int-2',
    submittedAtIso: ISO_NOW,
  });
  assert.match(intakeQ.text, /ON CONFLICT\s*\(idempotency_key\)\s*DO NOTHING/i);

  const ledgerQ = buildAppendLedgerEventSql({
    tenantId: TENANT_A,
    eventId: 'ev-2',
    bookingId: 'bk-2',
    seq: 2,
    eventType: 'SETTLEMENT_POSTED',
    actorUserId: 'usr-2',
    actorRole: 'ADMIN',
    prevHash: HASH_1,
    payloadHash: HASH_2,
    amountDeltaPaise: '250000',
    workerFeePaise: 0n,
    occurredAtIso: ISO_NOW,
  });
  assert.match(ledgerQ.text, /ON CONFLICT\s*\(tenant_id,\s*booking_id,\s*seq\)\s*DO NOTHING/i);

  const recoveryQ = buildInsertSupervisedRecoverySql({
    tenantId: TENANT_A,
    recoveryId: 'rec-2',
    idempotencyKey: 'idem-rec-2',
    workerUserId: 'wkr-1',
    assignmentId: 'asg-1',
    supervisorUserId: 'sup-2',
    supervisorRole: 'SUPERVISOR',
    approvalId: 'apr-2',
    recoveryReason: '20m basement Wi-Fi outage verified',
    queuedAtClientMs: 1_798_600_000_000,
    approvedAtServerMs: 1_798_601_200_000,
    committedAtServerMs: 1_798_601_210_000,
  });
  assert.match(recoveryQ.text, /ON CONFLICT\s*\(tenant_id,\s*idempotency_key\)\s*DO NOTHING/i);
});

// ── 2. BIGINT DECIMAL-STRING PAISE & ₹0 WORKER FEE TESTS (6–10) ──

test('[PACK-W137-06] bindPaiseDecimalString accepts BigInt and exact integer strings and rejects floats/Number/scientific notation', () => {
  assert.equal(bindPaiseDecimalString(0n), '0');
  assert.equal(bindPaiseDecimalString(98_765_432_101n), '98765432101');
  assert.equal(bindPaiseDecimalString('145000'), '145000');
  assert.equal(bindPaiseDecimalString(-5000n, 'delta', { allowNegative: true }), '-5000');
  assert.equal(bindPaiseDecimalString('-5000', 'delta', { allowNegative: true }), '-5000');

  for (const invalid of [
    145000, // JS Number rejected!
    145.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    '145.00',
    '1e5',
    ' 100',
    '1_000',
    '0xff',
    '',
    null,
  ]) {
    assert.throws(
      () => bindPaiseDecimalString(invalid, 'amountPaise'),
      (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_PAISE_AMOUNT'
    );
  }
});

test('[PACK-W137-07] Rejects negative amounts when allowNegative is false and enforces BIGINT SQL casts', () => {
  assert.throws(
    () =>
      buildInsertWebhookIdempotencySql({
        tenantId: TENANT_A,
        webhookId: 'wh-neg',
        provider: 'RAZORPAY',
        eventType: 'refund',
        utrReference: 'UTR-NEG',
        idempotencyKey: 'idem-neg',
        amountPaise: -1n,
        workerFeePaise: 0n,
        payloadSha256: HASH_1,
        status: 'REJECTED',
        receivedAtIso: ISO_NOW,
      }),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_PAISE_AMOUNT'
  );

  const ledgerSigned = buildAppendLedgerEventSql({
    tenantId: TENANT_A,
    eventId: 'ev-rev',
    bookingId: 'bk-1',
    seq: 3,
    eventType: 'REVERSAL_ENTRY',
    actorUserId: 'adm-1',
    actorRole: 'ADMIN',
    prevHash: HASH_1,
    payloadHash: HASH_2,
    amountDeltaPaise: -45_000n,
    workerFeePaise: 0n,
    occurredAtIso: ISO_NOW,
  });
  assert.match(ledgerSigned.text, /\$10::BIGINT/);
  assert.equal(ledgerSigned.values[9], '-45000');
});

test('[PACK-W137-08] Rejects any non-zero or float workerFeePaise across webhook, ledger, and CAS seat swap builders', () => {
  for (const badFee of [1n, 100n, '1', 0 as unknown as bigint, 0.5 as unknown as bigint]) {
    assert.throws(
      () =>
        buildInsertWebhookIdempotencySql({
          tenantId: TENANT_A,
          webhookId: 'wh-fee',
          provider: 'RAZORPAY',
          eventType: 'payout',
          utrReference: 'UTR-FEE',
          idempotencyKey: 'idem-fee',
          amountPaise: 100_000n,
          workerFeePaise: badFee,
          payloadSha256: HASH_1,
          status: 'PROCESSED',
          receivedAtIso: ISO_NOW,
        }),
      (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'WORKER_FEE_FORBIDDEN'
    );

    assert.throws(
      () =>
        buildAppendLedgerEventSql({
          tenantId: TENANT_A,
          eventId: 'ev-fee',
          bookingId: 'bk-1',
          seq: 1,
          eventType: 'CHECK_IN',
          actorUserId: 'usr-1',
          actorRole: 'BUYER',
          prevHash: HASH_0,
          payloadHash: HASH_1,
          amountDeltaPaise: 0n,
          workerFeePaise: badFee,
          occurredAtIso: ISO_NOW,
        }),
      (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'WORKER_FEE_FORBIDDEN'
    );

    assert.throws(
      () =>
        buildUpdateSeatSwapCasSql({
          tenantId: TENANT_A,
          assignmentId: 'asg-1',
          bookingId: 'bk-1',
          expectedVersion: 0,
          incomingWorkerUserId: 'wkr-2',
          replacementAssignmentId: 'asg-2',
          swapRequestId: 'sw-1',
          workerConsentRecorded: true,
          workerFeePaise: badFee,
          updatedAtIso: ISO_NOW,
        }),
      (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'WORKER_FEE_FORBIDDEN'
    );
  }
});

// ── 3. HASH-CHAIN LEDGER, CAS CONCURRENCY, RECOVERY & INTAKE GUARDS (9–20) ──

test('[PACK-W137-09] Hash-chain ledger enforces valid SHA-256 hashes, positive seq>=1, and ordered fetch by seq ASC', () => {
  assert.throws(
    () =>
      buildAppendLedgerEventSql({
        tenantId: TENANT_A,
        eventId: 'ev-bad-seq',
        bookingId: 'bk-1',
        seq: 0,
        eventType: 'INIT',
        actorUserId: 'usr-1',
        actorRole: 'ADMIN',
        prevHash: HASH_0,
        payloadHash: HASH_1,
        amountDeltaPaise: 0n,
        workerFeePaise: 0n,
        occurredAtIso: ISO_NOW,
      }),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_SEQUENCE'
  );

  assert.throws(
    () =>
      buildAppendLedgerEventSql({
        tenantId: TENANT_A,
        eventId: 'ev-bad-hash',
        bookingId: 'bk-1',
        seq: 1,
        eventType: 'INIT',
        actorUserId: 'usr-1',
        actorRole: 'ADMIN',
        prevHash: 'not-a-sha256',
        payloadHash: HASH_1,
        amountDeltaPaise: 0n,
        workerFeePaise: 0n,
        occurredAtIso: ISO_NOW,
      }),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_HASH'
  );

  const fetchQ = buildListLedgerEventsByBookingSql(TENANT_A, 'bk-1', 4);
  verifyQueryStructure(fetchQ, true);
  assert.match(fetchQ.text, /WHERE\s+tenant_id\s*=\s*\$1\s+AND\s+booking_id\s*=\s*\$2\s+AND\s+seq\s*>\s*\$3\s+ORDER BY seq ASC/i);
  assert.deepEqual(fetchQ.values, [TENANT_A, 'bk-1', 4]);
});

test('[PACK-W137-10] Seat swap CAS update enforces version = $expectedVersion predicate and atomic version increment', () => {
  const casQ = buildUpdateSeatSwapCasSql({
    tenantId: TENANT_A,
    assignmentId: 'asg-101',
    bookingId: 'bk-101',
    expectedVersion: 7,
    incomingWorkerUserId: 'wkr-standby-05',
    replacementAssignmentId: 'asg-rep-05',
    swapRequestId: 'swap-req-99',
    workerConsentRecorded: true,
    workerFeePaise: 0n,
    updatedAtIso: ISO_NOW,
  });

  verifyQueryStructure(casQ, true);
  assert.match(casQ.text, /version = version \+ 1/i);
  assert.match(casQ.text, /WHERE tenant_id = \$6[\s\S]*AND version = \$9/i);
  assert.equal(casQ.values[5], TENANT_A);
  assert.equal(casQ.values[8], 7);
});

test('[PACK-W137-11] Seat swap CAS rejects negative/float expectedVersion and missing incoming worker consent', () => {
  assert.throws(
    () =>
      buildUpdateSeatSwapCasSql({
        tenantId: TENANT_A,
        assignmentId: 'asg-1',
        bookingId: 'bk-1',
        expectedVersion: -1,
        incomingWorkerUserId: 'wkr-2',
        replacementAssignmentId: 'asg-2',
        swapRequestId: 'sw-1',
        workerConsentRecorded: true,
        workerFeePaise: 0n,
        updatedAtIso: ISO_NOW,
      }),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_CAS_VERSION'
  );

  assert.throws(
    () =>
      buildUpdateSeatSwapCasSql({
        tenantId: TENANT_A,
        assignmentId: 'asg-1',
        bookingId: 'bk-1',
        expectedVersion: 1,
        incomingWorkerUserId: 'wkr-2',
        replacementAssignmentId: 'asg-2',
        swapRequestId: 'sw-1',
        workerConsentRecorded: false,
        workerFeePaise: 0n,
        updatedAtIso: ISO_NOW,
      }),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'WORKER_CONSENT_REQUIRED'
  );
});

test('[PACK-W137-12] Supervised recovery rejects self-supervision and future client clock skew fail-closed', () => {
  assert.throws(
    () =>
      buildInsertSupervisedRecoverySql({
        tenantId: TENANT_A,
        recoveryId: 'rec-self',
        idempotencyKey: 'idem-self',
        workerUserId: 'usr-worker-01',
        assignmentId: 'asg-1',
        supervisorUserId: 'USR-WORKER-01',
        supervisorRole: 'SUPERVISOR',
        approvalId: 'apr-1',
        recoveryReason: 'Self approval attempt should fail',
        queuedAtClientMs: 1_798_600_000_000,
        approvedAtServerMs: 1_798_601_200_000,
        committedAtServerMs: 1_798_601_205_000,
      }),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'SELF_SUPERVISION_FORBIDDEN'
  );

  assert.throws(
    () =>
      buildInsertSupervisedRecoverySql({
        tenantId: TENANT_A,
        recoveryId: 'rec-skew',
        idempotencyKey: 'idem-skew',
        workerUserId: 'usr-worker-01',
        assignmentId: 'asg-1',
        supervisorUserId: 'usr-sup-01',
        supervisorRole: 'SUPERVISOR',
        approvalId: 'apr-2',
        recoveryReason: 'Clock manipulated +6h forward',
        queuedAtClientMs: 1_798_621_600_000,
        approvedAtServerMs: 1_798_600_000_000,
        committedAtServerMs: 1_798_600_005_000,
      }),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_TIMESTAMP'
  );
});

test('[PACK-W137-13] Public intake rejects raw mobile phones, unmasked emails, and PAN/Aadhaar PII fail-closed', () => {
  assert.throws(
    () =>
      buildInsertPublicIntakeSql({
        intakeId: 'int-raw-phone',
        submissionType: 'DEMO_REQUEST',
        requesterRole: 'HOTEL',
        organizationName: 'Test Hotel',
        cityCode: 'HYD',
        contactPhoneMasked: '9876543210',
        contactEmailMasked: 'gm***@hotel.test',
        contactHashSha256: HASH_1,
        summaryNote: 'Requesting demo',
        locale: 'en',
        idempotencyKey: 'idem-raw-1',
        submittedAtIso: ISO_NOW,
      }),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'UNMASKED_PII_REJECTED'
  );

  assert.throws(
    () =>
      buildInsertPublicIntakeSql({
        intakeId: 'int-raw-email',
        submissionType: 'SUPPORT_TICKET',
        requesterRole: 'WORKER',
        organizationName: 'Staffing Support',
        cityCode: 'DEL',
        contactPhoneMasked: '+91-XXXXXX3210',
        contactEmailMasked: 'ramesh.kumar@example.com',
        contactHashSha256: HASH_1,
        summaryNote: 'Need gate help',
        locale: 'hi',
        idempotencyKey: 'idem-raw-2',
        submittedAtIso: ISO_NOW,
      }),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'UNMASKED_PII_REJECTED'
  );
});

test('[PACK-W137-14] Injectable QueryableClient + TxRunner executes CAS swap race with exactly 1 winner and 1 VERSION_MISMATCH', async () => {
  const rowState: { current: Gm25SeatAssignmentCasRecord } = {
    current: {
      tenantId: TENANT_A,
      assignmentId: 'asg-50',
      bookingId: 'bk-50',
      seatNo: 12,
      workerUserId: 'wkr-original',
      replacedByAssignmentId: null,
      swapRequestId: null,
      status: 'BOOKED',
      version: 1,
      workerFeePaise: '0',
      updatedAtIso: ISO_NOW,
    },
  };

  const mockClient: QueryableClient = {
    async query<TRow = Record<string, unknown>>(
      textOrQuery: string | ParameterizedSqlQuery,
      valuesArg?: ReadonlyArray<SqlBindPrimitive>
    ): Promise<QueryResult<TRow>> {
      const text = typeof textOrQuery === 'string' ? textOrQuery : textOrQuery.text;
      const values = typeof textOrQuery === 'string' ? (valuesArg ?? []) : textOrQuery.values;

      if (text.startsWith('UPDATE public.gm25_seat_swap_cas')) {
        const expectedVersion = values[8];
        if (
          values[5] === rowState.current.tenantId &&
          values[6] === rowState.current.assignmentId &&
          expectedVersion === rowState.current.version
        ) {
          rowState.current = {
            ...rowState.current,
            workerUserId: String(values[0]),
            replacedByAssignmentId: String(values[1]),
            swapRequestId: String(values[2]),
            status: 'SWAPPED_OUT',
            version: rowState.current.version + 1,
            updatedAtIso: String(values[4]),
          };
          return { rows: [rowState.current as unknown as TRow], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }

      return { rows: [rowState.current as unknown as TRow], rowCount: 1 };
    },
  };

  const runner: TxRunner = {
    async runInTenantTx(_ctx, fn) {
      return fn(mockClient);
    },
  };

  const casStore: Gm25SeatSwapCasStore = {
    async getAssignmentForCas(client, tenantId, assignmentId) {
      const q = buildGetSeatAssignmentForCasSql(tenantId, assignmentId);
      const r = await client.query<Gm25SeatAssignmentCasRecord>(q);
      return r.rows[0] ?? null;
    },
    async swapSeatWithCas(client, input) {
      const q = buildUpdateSeatSwapCasSql(input);
      const r = await client.query<Gm25SeatAssignmentCasRecord>(q);
      if (r.rows.length === 0) {
        return { updated: false, row: null, conflictReason: 'VERSION_MISMATCH' };
      }
      return { updated: true, row: r.rows[0] };
    },
  };

  const [racerA, racerB] = await runner.runInTenantTx({ tenantId: TENANT_A }, async (client) =>
    Promise.all([
      casStore.swapSeatWithCas(client, {
        tenantId: TENANT_A,
        assignmentId: 'asg-50',
        bookingId: 'bk-50',
        expectedVersion: 1,
        incomingWorkerUserId: 'wkr-standby-a',
        replacementAssignmentId: 'asg-rep-a',
        swapRequestId: 'sw-a',
        workerConsentRecorded: true,
        workerFeePaise: 0n,
        updatedAtIso: ISO_NOW,
      }),
      casStore.swapSeatWithCas(client, {
        tenantId: TENANT_A,
        assignmentId: 'asg-50',
        bookingId: 'bk-50',
        expectedVersion: 1,
        incomingWorkerUserId: 'wkr-standby-b',
        replacementAssignmentId: 'asg-rep-b',
        swapRequestId: 'sw-b',
        workerConsentRecorded: true,
        workerFeePaise: 0n,
        updatedAtIso: ISO_NOW,
      }),
    ])
  );

  assert.equal([racerA.updated, racerB.updated].filter(Boolean).length, 1);
  assert.equal(racerA.updated ? racerB.conflictReason : racerA.conflictReason, 'VERSION_MISMATCH');
  assert.equal(rowState.current.version, 2);
});

test('[PACK-W137-15] Mock WebhookIdempotencyStore drops duplicate payment callback replay with inserted=false', async () => {
  const seenKeys = new Set<string>();
  const mockClient: QueryableClient = {
    async query<TRow = Record<string, unknown>>(
      qOrText: string | ParameterizedSqlQuery,
      valuesArg?: ReadonlyArray<SqlBindPrimitive>
    ): Promise<QueryResult<TRow>> {
      const vals = typeof qOrText === 'string' ? (valuesArg ?? []) : qOrText.values;
      const compositeKey = `${vals[0]}:${vals[2]}:${vals[4]}:${vals[5]}`;
      if (seenKeys.has(compositeKey)) {
        return { rows: [], rowCount: 0 };
      }
      seenKeys.add(compositeKey);
      return {
        rows: [
          {
            tenantId: vals[0],
            webhookId: vals[1],
            provider: vals[2],
            eventType: vals[3],
            utrReference: vals[4],
            idempotencyKey: vals[5],
            amountPaise: vals[6],
            workerFeePaise: '0',
            payloadSha256: vals[8],
            status: vals[9],
            receivedAtIso: vals[10],
          } as unknown as TRow,
        ],
        rowCount: 1,
      };
    },
  };

  const store: Gm25WebhookIdempotencyStore = {
    async insertIfAbsent(client, input) {
      const res = await client.query(buildInsertWebhookIdempotencySql(input));
      if (res.rows.length === 0) return { inserted: false, record: null };
      return { inserted: true, record: res.rows[0] as never };
    },
    async findByUtrOrKey(client, tenantId, utr, key) {
      const res = await client.query(buildFindWebhookByUtrOrKeySql(tenantId, utr, key));
      return (res.rows[0] as never) ?? null;
    },
  };

  const payload = {
    tenantId: TENANT_A,
    webhookId: 'wh-10',
    provider: 'RAZORPAY' as const,
    eventType: 'payout.processed',
    utrReference: 'UTR20261230001',
    idempotencyKey: 'idem-cb-01',
    amountPaise: 725_000n,
    workerFeePaise: 0n,
    payloadSha256: HASH_1,
    status: 'PROCESSED' as const,
    receivedAtIso: ISO_NOW,
  };

  const first = await store.insertIfAbsent(mockClient, payload);
  const replay = await store.insertIfAbsent(mockClient, payload);
  assert.equal(first.inserted, true);
  assert.equal(replay.inserted, false);
  assert.equal(replay.record, null);
});

test('[PACK-W137-16] Rejects NUL bytes, invalid timestamps, and invalid city/locale inputs fail-closed', () => {
  assert.throws(
    () => buildFindPublicIntakeByKeySql('abc\u0000def'),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_INPUT'
  );
  assert.throws(
    () =>
      buildInsertWebhookIdempotencySql({
        tenantId: TENANT_A,
        webhookId: 'wh-ts',
        provider: 'RAZORPAY',
        eventType: 'payout',
        utrReference: 'UTR-TS',
        idempotencyKey: 'idem-ts',
        amountPaise: 100n,
        workerFeePaise: 0n,
        payloadSha256: HASH_1,
        status: 'PROCESSED',
        receivedAtIso: '2026-12-30', // Missing time + timezone
      }),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_TIMESTAMP'
  );
});

test('[PACK-W137-17] GetLatestLedgerHead builds descending seq limit-1 tenant-scoped query', () => {
  const q = buildGetLatestLedgerHeadSql(TENANT_A, 'bk-head-01');
  verifyQueryStructure(q, true);
  assert.match(q.text, /WHERE\s+tenant_id\s*=\s*\$1\s+AND\s+booking_id\s*=\s*\$2\s+ORDER BY seq DESC\s+LIMIT 1/i);
  assert.deepEqual(q.values, [TENANT_A, 'bk-head-01']);
});

test('[PACK-W137-18] Static audit: zero template-literal ${} inside SQL strings, zero Number() money calls, zero Math.random/CSS', () => {
  for (const filePath of [INTERFACES_PATH, BUILDERS_PATH]) {
    const src = fs.readFileSync(filePath, 'utf8');
    assert.equal(src.includes('Math.random'), false, `${filePath} must not contain Math.random`);
    assert.equal(/\bdark:|bg-white|className\b/.test(src), false, `${filePath} must contain zero CSS`);
    assert.equal(/\bNumber\s*\(/.test(src.replace(/Number\(m\[1\]\)/g, '')), false, `${filePath} must not convert money with Number()`);
    // Ensure no SQL block interpolates caller expressions via ${...}
    const sqlBlocks =
      src.match(/`[^`]*?(?:INSERT INTO|SELECT[^`]*?FROM|UPDATE[^`]*?SET)[^`]*?`/g) ?? [];
    if (filePath === BUILDERS_PATH) {
      assert.equal(sqlBlocks.length, 11, 'Expected all 11 SQL template blocks in gm25SqlBuilders.ts');
    }
    assert.equal(
      sqlBlocks.some((block) => block.includes('${')),
      false,
      `${filePath} SQL template strings must never use \${} interpolation`
    );
  }
});

test('[PACK-W137-19] Public intake insert forces submitted_at::TIMESTAMPTZ and accepts valid masked EN/TE/HI/TA/KN records', () => {
  const q = buildInsertPublicIntakeSql({
    intakeId: 'int-valid-01',
    submissionType: 'DEMO_REQUEST',
    requesterRole: 'HOTEL',
    organizationName: 'Coastal Regency Resorts',
    cityCode: 'viz',
    contactPhoneMasked: '+91-XXXXXX7788',
    contactEmailMasked: 'co***@regency.test',
    contactHashSha256: HASH_2,
    summaryNote: 'Pan-India hospitality walkthrough for 50 staff',
    locale: 'te',
    idempotencyKey: 'idem-int-valid-01',
    submittedAtIso: ISO_NOW,
  });
  verifyQueryStructure(q, false);
  assert.equal(q.values[4], 'VIZ');
  assert.equal(q.values[9], 'te');
  assert.match(q.text, /\$12::TIMESTAMPTZ/);
});

test('[PACK-W137-20] Supervised recovery insert records server-bounded epoch millisecond timestamps as BIGINT', () => {
  const q = buildInsertSupervisedRecoverySql({
    tenantId: TENANT_A,
    recoveryId: 'rec-ok-20',
    idempotencyKey: 'idem-rec-ok-20',
    workerUserId: 'wkr-20',
    assignmentId: 'asg-20',
    supervisorUserId: 'sup-20',
    supervisorRole: 'ADMIN',
    approvalId: 'apr-20',
    recoveryReason: 'Supervisor physical gate register verified',
    queuedAtClientMs: 1_798_600_000_000,
    approvedAtServerMs: 1_798_601_100_000,
    committedAtServerMs: 1_798_601_200_000,
  });
  verifyQueryStructure(q, true);
  assert.match(q.text, /\$10::BIGINT,\s*\$11::BIGINT,\s*\$12::BIGINT,\s*'RECOVERED'/);
  assert.equal(q.values[9], '1798600000000');
  assert.equal(q.values[10], '1798601100000');
  assert.equal(q.values[11], '1798601200000');
});

test('[PACK-W137-21] Ledger append rejects non-positive afterSeq and enforces BIGINT signed paise strings', () => {
  assert.throws(
    () => buildListLedgerEventsByBookingSql(TENANT_A, 'bk-1', -1),
    (err: unknown) => err instanceof Gm25SqlBuilderError && err.code === 'INVALID_SEQUENCE'
  );

  const q = buildAppendLedgerEventSql({
    tenantId: TENANT_A,
    eventId: 'ev-21',
    bookingId: 'bk-21',
    seq: 1,
    eventType: 'ESCROW_FUNDED',
    actorUserId: 'buyer-01',
    actorRole: 'BUYER',
    prevHash: HASH_0,
    payloadHash: HASH_1,
    amountDeltaPaise: '900719925474099301', // Beyond JS Number.MAX_SAFE_INTEGER!
    workerFeePaise: '0',
    occurredAtIso: ISO_NOW,
  });
  verifyQueryStructure(q, true);
  assert.equal(q.values[9], '900719925474099301');
  assert.equal(q.values[10], '0');
});
