import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_WEBHOOK_MAX_SKEW_MS,
  HONEST_INITIAL_WEBHOOK_STATE,
  WebhookIntakeProcessor,
  createPendingSettlementState,
  resolveWebhookTransition,
  signWebhookPayloadHmacSha256,
  validateWebhookReplayWindow,
  verifyWebhookHmacSha256,
  type RawWebhookPayoutEnvelope,
} from '../src/domain/gm25/gm25WebhookIntakeContract';

import {
  PAN_INDIA_CITY_CODES,
  PAN_INDIA_CITY_META,
  PUBLIC_DEMO_INTAKE_POLICY,
  PUBLIC_SUPPORT_INTAKE_POLICY,
  buildPublicIntakeRateLimitKey,
  isHoneypotTriggered,
  maskEmailAddress,
  maskPhoneNumber,
  validatePublicContactSupportIntake,
  validatePublicHotelsDemoIntake,
} from '../src/domain/gm25/gm25PublicIntakeContract';

import {
  GENESIS_LEDGER_PREV_HASH,
  GM25_LEDGER_STAGES,
  appendLedgerEvent,
  verifyEventLedgerChain,
  verifyPaiseConservation,
  type Gm25LedgerEntry,
  type LedgerPaiseBreakdown,
} from '../src/domain/gm25/gm25EventLedgerContract';

const TEST_WEBHOOK_SECRET = 'whsec_test_gm25_9876543210_secret_key';
const BASE_NOW_MS = 1_798_672_000_000;

function makeValidRawEnvelope(overrides: Partial<RawWebhookPayoutEnvelope> = {}): RawWebhookPayoutEnvelope {
  return {
    provider: 'RAZORPAYX',
    eventId: 'evt_payout_0001',
    eventType: 'PROVIDER_SETTLED',
    settlementId: 'stl_2026_001',
    payeeId: 'wrk_2026_009',
    utr_reference: 'HDFCR5202612300001',
    idempotency_key: 'gm25_idem_key_000000000000001',
    disbursementRail: 'BANK_DBT_IMPS',
    amountPaise: '150000',
    workerFeePaise: '0',
    eventTimestampMs: BASE_NOW_MS - 1_000,
    ...overrides,
  };
}

function makeBalancedFinancials(overrides: Partial<LedgerPaiseBreakdown> = {}): LedgerPaiseBreakdown {
  return {
    workerWagePaise: 100000n,
    agencyCommissionPaise: 15000n,
    platformFeePaise: 5000n,
    workerFeePaise: 0n,
    grossTaxablePaise: 120000n,
    gstPaise: 21600n,
    grossWithGstPaise: 141600n,
    tdsPaise: 2400n,
    netPayablePaise: 139200n,
    ...overrides,
  };
}

// ============================================================================
// 1. GM25 Webhook Intake & Security Contract Tests (Tests 01-10)
// ============================================================================

test('01. HMAC-SHA256 valid raw & sha256= prefixed signatures verify via timingSafeEqual', () => {
  const rawBody = JSON.stringify(makeValidRawEnvelope());
  const sig = signWebhookPayloadHmacSha256(rawBody, TEST_WEBHOOK_SECRET);

  const resRaw = verifyWebhookHmacSha256({
    rawBody,
    signatureHeader: sig,
    secret: TEST_WEBHOOK_SECRET,
  });
  assert.equal(resRaw.ok, true);

  const resPrefixed = verifyWebhookHmacSha256({
    rawBody,
    signatureHeader: `sha256=${sig.toUpperCase()}`,
    secret: TEST_WEBHOOK_SECRET,
  });
  assert.equal(resPrefixed.ok, true);
});

test('02. HMAC-SHA256 rejects tampered body and flipped signature bytes', () => {
  const rawBody = JSON.stringify(makeValidRawEnvelope({ amountPaise: '150000' }));
  const sig = signWebhookPayloadHmacSha256(rawBody, TEST_WEBHOOK_SECRET);
  const tamperedBody = JSON.stringify(makeValidRawEnvelope({ amountPaise: '950000' }));

  const bodyTampered = verifyWebhookHmacSha256({
    rawBody: tamperedBody,
    signatureHeader: sig,
    secret: TEST_WEBHOOK_SECRET,
  });
  assert.equal(bodyTampered.ok, false);
  if (!bodyTampered.ok) {
    assert.equal(bodyTampered.code, 'SIGNATURE_INVALID');
  }

  const flipped = `${sig[0] === 'a' ? 'b' : 'a'}${sig.slice(1)}`;
  const sigFlipped = verifyWebhookHmacSha256({
    rawBody,
    signatureHeader: flipped,
    secret: TEST_WEBHOOK_SECRET,
  });
  assert.equal(sigFlipped.ok, false);
  if (!sigFlipped.ok) {
    assert.equal(sigFlipped.code, 'SIGNATURE_INVALID');
  }
});

test('03. HMAC-SHA256 safely rejects wrong-length / empty / non-hex signatures without throwing RangeError', () => {
  const rawBody = JSON.stringify(makeValidRawEnvelope());

  for (const badSig of ['short', 'ab'.repeat(40), 'z'.repeat(64)]) {
    const res = verifyWebhookHmacSha256({
      rawBody,
      signatureHeader: badSig,
      secret: TEST_WEBHOOK_SECRET,
    });
    assert.equal(res.ok, false);
  }

  const missingSig = verifyWebhookHmacSha256({
    rawBody,
    signatureHeader: '   ',
    secret: TEST_WEBHOOK_SECRET,
  });
  assert.equal(missingSig.ok, false);
  if (!missingSig.ok) assert.equal(missingSig.code, 'SIGNATURE_MISSING');

  const missingSecret = verifyWebhookHmacSha256({
    rawBody,
    signatureHeader: 'a'.repeat(64),
    secret: 'too-short',
  });
  assert.equal(missingSecret.ok, false);
  if (!missingSecret.ok) assert.equal(missingSecret.code, 'SECRET_MISSING');
});

test('04. Replay window rejects stale, future-skewed, and NaN/non-positive timestamps', () => {
  const inside = validateWebhookReplayWindow({
    eventTimestampMs: BASE_NOW_MS - DEFAULT_WEBHOOK_MAX_SKEW_MS + 100,
    serverNowMs: BASE_NOW_MS,
  });
  assert.equal(inside.ok, true);

  const stale = validateWebhookReplayWindow({
    eventTimestampMs: BASE_NOW_MS - DEFAULT_WEBHOOK_MAX_SKEW_MS - 1,
    serverNowMs: BASE_NOW_MS,
  });
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.code, 'TIMESTAMP_STALE');

  const future = validateWebhookReplayWindow({
    eventTimestampMs: BASE_NOW_MS + DEFAULT_WEBHOOK_MAX_SKEW_MS + 1,
    serverNowMs: BASE_NOW_MS,
  });
  assert.equal(future.ok, false);
  if (!future.ok) assert.equal(future.code, 'TIMESTAMP_FUTURE_SKEW');

  const invalid = validateWebhookReplayWindow({
    eventTimestampMs: Number.NaN,
    serverNowMs: BASE_NOW_MS,
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.code, 'TIMESTAMP_INVALID');
});

test('05. Honest state machine defaults to PENDING PROVIDER CONFIRMATION and blocks unsigned transitions', () => {
  assert.equal(createPendingSettlementState(), HONEST_INITIAL_WEBHOOK_STATE);
  assert.equal(HONEST_INITIAL_WEBHOOK_STATE, 'PENDING PROVIDER CONFIRMATION');

  const unsigned = resolveWebhookTransition({
    currentState: 'PENDING PROVIDER CONFIRMATION',
    eventType: 'PROVIDER_SETTLED',
    signatureVerified: false,
  });
  assert.equal(unsigned.ok, false);
  if (!unsigned.ok) assert.equal(unsigned.code, 'UNSIGNED_TRANSITION_BLOCKED');

  const processor = new WebhookIntakeProcessor();
  const ackBody = JSON.stringify(makeValidRawEnvelope({ eventType: 'PROVIDER_ACK_QUEUED' }));
  const ackOutcome = processor.processSignedWebhook({
    rawBody: ackBody,
    signatureHeader: signWebhookPayloadHmacSha256(ackBody, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs: BASE_NOW_MS,
  });
  assert.equal(ackOutcome.ok, true);
  if (ackOutcome.ok) {
    assert.equal(ackOutcome.state, 'PENDING PROVIDER CONFIRMATION');
    assert.equal(ackOutcome.status, 202);
  }
});

test('06. Signed PROVIDER_SETTLED & idempotent duplicate utr_reference/idempotency_key produce 0 duplicate payouts', () => {
  const processor = new WebhookIntakeProcessor();
  const rawBody = JSON.stringify(makeValidRawEnvelope({ eventType: 'PROVIDER_SETTLED' }));
  const sig = signWebhookPayloadHmacSha256(rawBody, TEST_WEBHOOK_SECRET);

  const first = processor.processSignedWebhook({
    rawBody,
    signatureHeader: sig,
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs: BASE_NOW_MS,
  });
  assert.equal(first.ok, true);
  if (first.ok) {
    assert.equal(first.disposition, 'ACCEPTED_NEW');
    assert.equal(first.state, 'CONFIRMED_SETTLED');
    assert.equal(first.envelope.amountPaise, 150000n);
    assert.equal(first.envelope.workerFeePaise, 0n);
  }

  // Explicit synthetic COMMIT; preparation itself is read-only.
  if (first.ok) processor.recordCommittedWebhookReplay(first);
  const replay = processor.processSignedWebhook({
    rawBody,
    signatureHeader: sig,
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs: BASE_NOW_MS + 1_000,
  });
  assert.equal(replay.ok, true);
  if (replay.ok) {
    assert.equal(replay.disposition, 'IDEMPOTENT_REPLAY');
    assert.equal(replay.state, 'CONFIRMED_SETTLED');
  }
});

test('07. Conflicting duplicate idempotency_key rejects fail-closed with 409 PAYLOAD_FINGERPRINT_MISMATCH', () => {
  const processor = new WebhookIntakeProcessor();
  const body1 = JSON.stringify(makeValidRawEnvelope({ amountPaise: '150000' }));
  const first = processor.processSignedWebhook({
    rawBody: body1,
    signatureHeader: signWebhookPayloadHmacSha256(body1, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs: BASE_NOW_MS,
  });
  assert.equal(first.ok, true);

  if (first.ok) processor.recordCommittedWebhookReplay(first);
  const bodyConflict = JSON.stringify(makeValidRawEnvelope({ amountPaise: '199999' }));
  const conflict = processor.processSignedWebhook({
    rawBody: bodyConflict,
    signatureHeader: signWebhookPayloadHmacSha256(bodyConflict, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs: BASE_NOW_MS + 500,
  });
  assert.equal(conflict.ok, false);
  if (!conflict.ok) {
    assert.equal(conflict.status, 409);
    assert.equal(conflict.kind, 'CONFLICT');
    assert.equal(conflict.code, 'PAYLOAD_FINGERPRINT_MISMATCH');
  }
});

test('08. Conflicting duplicate utr_reference with new idempotency_key rejects fail-closed with 409 DUPLICATE_UTR', () => {
  const processor = new WebhookIntakeProcessor();
  const body1 = JSON.stringify(makeValidRawEnvelope());
  const first = processor.processSignedWebhook({
    rawBody: body1,
    signatureHeader: signWebhookPayloadHmacSha256(body1, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs: BASE_NOW_MS,
  });
  assert.equal(first.ok, true);
  if (first.ok) processor.recordCommittedWebhookReplay(first);

  const bodyUtrReplay = JSON.stringify(
    makeValidRawEnvelope({
      idempotency_key: 'gm25_idem_key_999999999999999',
    })
  );
  const conflict = processor.processSignedWebhook({
    rawBody: bodyUtrReplay,
    signatureHeader: signWebhookPayloadHmacSha256(bodyUtrReplay, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs: BASE_NOW_MS + 500,
  });
  assert.equal(conflict.ok, false);
  if (!conflict.ok) {
    assert.equal(conflict.status, 409);
    assert.equal(conflict.code, 'DUPLICATE_UTR');
  }
});

test('09. Non-zero workerFeePaise and malformed float amounts reject fail-closed', () => {
  const processor = new WebhookIntakeProcessor();

  const nonZeroFeeBody = JSON.stringify(makeValidRawEnvelope({ workerFeePaise: '100' }));
  const nonZeroRes = processor.processSignedWebhook({
    rawBody: nonZeroFeeBody,
    signatureHeader: signWebhookPayloadHmacSha256(nonZeroFeeBody, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs: BASE_NOW_MS,
  });
  assert.equal(nonZeroRes.ok, false);
  if (!nonZeroRes.ok) {
    assert.equal(nonZeroRes.status, 422);
    assert.equal(nonZeroRes.code, 'NON_ZERO_WORKER_FEE_FORBIDDEN');
  }

  const floatBody = JSON.stringify(makeValidRawEnvelope({ amountPaise: '1500.50' }));
  const floatRes = processor.processSignedWebhook({
    rawBody: floatBody,
    signatureHeader: signWebhookPayloadHmacSha256(floatBody, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs: BASE_NOW_MS,
  });
  assert.equal(floatRes.ok, false);
  if (!floatRes.ok) {
    assert.equal(floatRes.code, 'INVALID_AMOUNT_PAISE');
  }
});

test('10. Zero-wallet invariant rejects wallet fields (root & nested) and wallet disbursement rails', () => {
  const processor = new WebhookIntakeProcessor();

  const walletFieldBody = JSON.stringify(
    makeValidRawEnvelope({
      meta: { worker_wallet_id: 'wal_forbidden_1' },
    })
  );
  const resField = processor.processSignedWebhook({
    rawBody: walletFieldBody,
    signatureHeader: signWebhookPayloadHmacSha256(walletFieldBody, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs: BASE_NOW_MS,
  });
  assert.equal(resField.ok, false);
  if (!resField.ok) {
    assert.equal(resField.status, 422);
    assert.equal(resField.code, 'ZERO_WALLET_INVARIANT_VIOLATION');
  }

  const walletRailBody = JSON.stringify(
    makeValidRawEnvelope({ disbursementRail: 'WORKER_WALLET' })
  );
  const resRail = processor.processSignedWebhook({
    rawBody: walletRailBody,
    signatureHeader: signWebhookPayloadHmacSha256(walletRailBody, TEST_WEBHOOK_SECRET),
    secret: TEST_WEBHOOK_SECRET,
    serverNowMs: BASE_NOW_MS,
  });
  assert.equal(resRail.ok, false);
  if (!resRail.ok) {
    assert.equal(resRail.status, 422);
    assert.equal(resRail.code, 'ZERO_WALLET_INVARIANT_VIOLATION');
  }
});

// ============================================================================
// 2. GM25 Public Intake Zod, Honeypot, Rate-Limit, Masking & Pan-India Tests (Tests 11-17)
// ============================================================================

test('11. public.hotels.demo Zod strict schema validates pan-India demo input and blocks unknown keys / missing CSRF', () => {
  const valid = validatePublicHotelsDemoIntake({
    payload: {
      venueName: 'Grand Pavilion Convention Centre',
      city: 'MUMBAI',
      contactEmail: 'Ops@GrandPavilion.in',
      shiftFocus: 'Banquet Stewards and Culinary Support',
      estimatedHeadcount: 40,
      website_url_trap: '',
    },
    csrfToken: 'csrf_tok_1234567890abcdef',
    clientIp: '203.0.113.42',
    nowMs: BASE_NOW_MS,
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.data.city, 'MUMBAI');
    assert.equal(valid.data.contactEmail, 'ops@grandpavilion.in');
    assert.equal(valid.maskedLogProjection.requiresCsrf, true);
    assert.equal(valid.maskedLogProjection.corridor, 'WEST');
  }

  const missingCsrf = validatePublicHotelsDemoIntake({
    payload: {
      venueName: 'Grand Pavilion',
      city: 'MUMBAI',
      contactEmail: 'ops@grandpavilion.in',
      shiftFocus: 'Banquet stewards',
    },
    csrfToken: '',
    clientIp: '203.0.113.42',
    nowMs: BASE_NOW_MS,
  });
  assert.equal(missingCsrf.ok, false);
  if (!missingCsrf.ok) {
    assert.equal(missingCsrf.status, 403);
    assert.equal(missingCsrf.code, 'CSRF_TOKEN_REQUIRED');
  }

  const extraField = validatePublicHotelsDemoIntake({
    payload: {
      venueName: 'Grand Pavilion',
      city: 'MUMBAI',
      contactEmail: 'ops@grandpavilion.in',
      shiftFocus: 'Banquet stewards',
      adminOverrideRole: 'ADMIN',
    },
    csrfToken: 'csrf_tok_1234567890abcdef',
    clientIp: '203.0.113.42',
    nowMs: BASE_NOW_MS,
  });
  assert.equal(extraField.ok, false);
  if (!extraField.ok) {
    assert.equal(extraField.status, 422);
    assert.equal(extraField.code, 'VALIDATION_FAILED');
  }
});

test('12. public.contact.support Zod strict schema enforces text bounds and blocks raw Aadhaar/PAN/phone in free text', () => {
  const validSupport = validatePublicContactSupportIntake({
    payload: {
      channel: 'WORKER_ZERO_FEE_HELPLINE',
      city: 'KOLKATA',
      subject: 'Direct DBT settlement inquiry',
      message: 'Need verification that direct IMPS payout cleared without wallet deduction.',
      reporterEmail: 'worker.help@example.org',
    },
    csrfToken: 'csrf_tok_1234567890abcdef',
    clientIp: '198.51.100.7',
    nowMs: BASE_NOW_MS,
  });
  assert.equal(validSupport.ok, true);

  const piiLeakSupport = validatePublicContactSupportIntake({
    payload: {
      channel: 'DPDP_PRIVACY_GRIEVANCE',
      city: 'DELHI_NCR',
      subject: 'Aadhaar check',
      message: 'My Aadhaar number 1234 5678 9012 needs masking immediately.',
    },
    csrfToken: 'csrf_tok_1234567890abcdef',
    clientIp: '198.51.100.7',
    nowMs: BASE_NOW_MS,
  });
  assert.equal(piiLeakSupport.ok, false);
  if (!piiLeakSupport.ok) {
    assert.equal(piiLeakSupport.status, 422);
    assert.equal(piiLeakSupport.code, 'VALIDATION_FAILED');
  }
});

test('13. Honeypot guard cleanly rejects automated spam submissions', () => {
  assert.equal(isHoneypotTriggered('https://spam.example'), true);
  assert.equal(isHoneypotTriggered('   '), false);

  const botAttempt = validatePublicHotelsDemoIntake({
    payload: {
      venueName: 'Sunrise Convention Hall',
      city: 'BENGALURU',
      contactEmail: 'bot@spam.example',
      shiftFocus: 'Housekeeping shifts',
      website_url_trap: 'http://buy-links-now.example',
    },
    csrfToken: 'csrf_tok_1234567890abcdef',
    clientIp: '203.0.113.88',
    nowMs: BASE_NOW_MS,
  });
  assert.equal(botAttempt.ok, false);
  if (!botAttempt.ok) {
    assert.equal(botAttempt.status, 400);
    assert.equal(botAttempt.code, 'BOT_HONEYPOT_TRIGGERED');
  }
});

test('14. Deterministic rate-limit bucket key builder is stable and contains ZERO raw PII', () => {
  const rawIp = '203.0.113.99';
  const rawEmail = 'GM.Operations@TajExampleHotel.co.in';

  const keyA = buildPublicIntakeRateLimitKey({
    destination: 'public.hotels.demo',
    clientIp: rawIp,
    contactEmail: rawEmail,
    windowBucketEpoch: 1998524,
  });
  const keyB = buildPublicIntakeRateLimitKey({
    destination: 'public.hotels.demo',
    clientIp: ' 203.0.113.99 ',
    contactEmail: 'gm.operations@tajexamplehotel.co.in',
    windowBucketEpoch: 1998524,
  });
  const keyNextWindow = buildPublicIntakeRateLimitKey({
    destination: 'public.hotels.demo',
    clientIp: rawIp,
    contactEmail: rawEmail,
    windowBucketEpoch: 1998525,
  });

  assert.equal(keyA, keyB);
  assert.notEqual(keyA, keyNextWindow);
  assert.equal(keyA.startsWith('rl:gm25:public.hotels.demo:1998524:'), true);
  assert.equal(keyA.includes(rawIp), false);
  assert.equal(keyA.toLowerCase().includes('tajexamplehotel'), false);
  assert.equal(keyA.toLowerCase().includes('gm.operations'), false);
});

test('15. Masked PII projection hides raw email/phone strictly before logging', () => {
  assert.equal(maskEmailAddress('ops.lead@grandhotel.co.in'), 'o***@g***.in');
  assert.equal(maskPhoneNumber('+91 9876543210'), '******3210');

  const res = validatePublicContactSupportIntake({
    payload: {
      channel: 'VENUE_ENTERPRISE_DESK',
      city: 'JAIPUR',
      subject: 'Invoice clarification',
      message: 'Confirming intra-state GST treatment for Jaipur property bookings.',
      reporterEmail: 'finance.director@royalpalace.in',
    },
    csrfToken: 'csrf_tok_1234567890abcdef',
    clientIp: '203.0.113.10',
    nowMs: BASE_NOW_MS,
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.maskedLogProjection.contactEmailMasked, 'f***@r***.in');
    assert.equal(JSON.stringify(res.maskedLogProjection).includes('royalpalace'), false);
    assert.equal(JSON.stringify(res.maskedLogProjection).includes('203.0.113.10'), false);
  }
});

test('16. Explicit CSRF metadata flags and pan-India city enum avoid single-city lock', () => {
  assert.equal(PUBLIC_DEMO_INTAKE_POLICY.requiresCsrf, true);
  assert.equal(PUBLIC_DEMO_INTAKE_POLICY.csrfHeaderName, 'X-CSRF-Token');
  assert.equal(PUBLIC_DEMO_INTAKE_POLICY.singleCityLocked, false);

  assert.equal(PUBLIC_SUPPORT_INTAKE_POLICY.requiresCsrf, true);
  assert.equal(PUBLIC_SUPPORT_INTAKE_POLICY.panIndiaEnabled, true);
  assert.equal(PUBLIC_SUPPORT_INTAKE_POLICY.singleCityLocked, false);

  const corridors = new Set(Object.values(PAN_INDIA_CITY_META).map((m) => m.corridor));
  for (const required of ['NORTH', 'WEST', 'SOUTH', 'EAST', 'MULTI_REGION']) {
    assert.equal(corridors.has(required as never), true, `Missing pan-India corridor ${required}`);
  }
  assert.equal(PAN_INDIA_CITY_CODES.length >= 16, true);
});

// ============================================================================
// 3. GM25 Event Ledger SHA-256 Hash Chain & BigInt Conservation Tests (Tests 17-24)
// ============================================================================

function buildFullSixStageLedger(financialsOverride?: LedgerPaiseBreakdown): Gm25LedgerEntry[] {
  const zeroMoney: LedgerPaiseBreakdown = {
    workerWagePaise: 0n,
    agencyCommissionPaise: 0n,
    platformFeePaise: 0n,
    workerFeePaise: 0n,
    grossTaxablePaise: 0n,
    gstPaise: 0n,
    grossWithGstPaise: 0n,
    tdsPaise: 0n,
    netPayablePaise: 0n,
  };
  const settledMoney = financialsOverride ?? makeBalancedFinancials();

  let chain: Gm25LedgerEntry[] = [];
  chain = appendLedgerEvent(chain, {
    eventId: 'evt_01_dispatch',
    bookingId: 'bk_panindia_01',
    stage: 'dispatch',
    occurredAtIso: '2026-12-30T10:00:00.000Z',
    actorId: 'usr_buyer_01',
    metadata: { city: 'MUMBAI', zoneCode: 'BANQUET_A' },
    financials: zeroMoney,
  });
  chain = appendLedgerEvent(chain, {
    eventId: 'evt_02_attendance',
    bookingId: 'bk_panindia_01',
    stage: 'attendance',
    occurredAtIso: '2026-12-30T12:00:00.000Z',
    actorId: 'usr_worker_01',
    metadata: { gateQrVerified: true },
    financials: zeroMoney,
  });
  chain = appendLedgerEvent(chain, {
    eventId: 'evt_03_standby',
    bookingId: 'bk_panindia_01',
    stage: 'standby',
    occurredAtIso: '2026-12-30T12:30:00.000Z',
    actorId: 'usr_agency_01',
    metadata: { standbyAllocated: 1 },
    financials: zeroMoney,
  });
  chain = appendLedgerEvent(chain, {
    eventId: 'evt_04_muster',
    bookingId: 'bk_panindia_01',
    stage: 'muster',
    occurredAtIso: '2026-12-30T20:00:00.000Z',
    actorId: 'usr_captain_01',
    metadata: { approvedHeads: 12 },
    financials: zeroMoney,
  });
  chain = appendLedgerEvent(chain, {
    eventId: 'evt_05_invoice',
    bookingId: 'bk_panindia_01',
    stage: 'invoice',
    occurredAtIso: '2026-12-30T21:00:00.000Z',
    actorId: 'usr_checker_01',
    metadata: { supplyType: 'INTRA_STATE' },
    financials: settledMoney,
  });
  chain = appendLedgerEvent(chain, {
    eventId: 'evt_06_settlement',
    bookingId: 'bk_panindia_01',
    stage: 'settlement',
    occurredAtIso: '2026-12-30T22:00:00.000Z',
    actorId: 'sys_dbt_worker',
    metadata: { utrReference: 'HDFCR5202612300001' },
    financials: zeroMoney,
  });
  return chain;
}

test('17. Event ledger appends and verifies all 6 stages dispatch -> attendance -> standby -> muster -> invoice -> settlement', () => {
  const chain = buildFullSixStageLedger();
  assert.equal(chain[0].prevHash, GENESIS_LEDGER_PREV_HASH);
  assert.equal(chain[1].prevHash, chain[0].entryHash);

  const verified = verifyEventLedgerChain(chain);
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.length, 6);
    assert.equal(verified.headSeq, 6);
    assert.deepEqual(verified.stageTrace, [...GM25_LEDGER_STAGES]);
    assert.equal(verified.totals.workerWagePaise, 100000n);
    assert.equal(verified.totals.netPayablePaise, 139200n);
  }
});

test('18. Tamper detector catches modified payload metadata or monetary amount', () => {
  const chain = buildFullSixStageLedger();
  const forged = chain.map((entry, idx) =>
    idx === 4
      ? {
          ...entry,
          metadata: { ...entry.metadata, supplyType: 'INTER_STATE' },
        }
      : entry
  );

  const verified = verifyEventLedgerChain(forged);
  assert.equal(verified.ok, false);
  if (!verified.ok) {
    assert.equal(verified.code, 'PAYLOAD_TAMPERED');
    assert.equal(verified.index, 4);
  }
});

test('19. Tamper detector catches broken prevHash chain links', () => {
  const chain = buildFullSixStageLedger();
  const forged = chain.map((entry, idx) =>
    idx === 2 ? { ...entry, prevHash: 'f'.repeat(64) } : entry
  );

  const verified = verifyEventLedgerChain(forged);
  assert.equal(verified.ok, false);
  if (!verified.ok) {
    assert.equal(verified.code, 'BROKEN_PREV_HASH');
    assert.equal(verified.index, 2);
  }
});

test('20. Tamper detector catches skipped seq or reordered ledger entries', () => {
  const chain = buildFullSixStageLedger();
  // Remove seq=2 leaving gap [1, 3, 4, 5, 6]
  const gapped = [chain[0], ...chain.slice(2)];

  const verified = verifyEventLedgerChain(gapped);
  assert.equal(verified.ok, false);
  if (!verified.ok) {
    assert.equal(verified.code, 'SEQUENCE_DISCONTINUITY');
    assert.equal(verified.index, 1);
  }
});

test('21. Tamper detector catches forged entryHash headers even with intact payloadHash', () => {
  const chain = buildFullSixStageLedger();
  const forged = chain.map((entry, idx) =>
    idx === 3 ? { ...entry, entryHash: '1'.repeat(64) } : entry
  );

  const verified = verifyEventLedgerChain(forged);
  assert.equal(verified.ok, false);
  if (!verified.ok) {
    assert.equal(verified.code, 'ENTRY_HASH_TAMPERED');
    assert.equal(verified.index, 3);
  }
});

test('22. BigInt paise conservation handles > Number.MAX_SAFE_INTEGER with zero float drift', () => {
  const largeWorker = 9_007_199_254_740_995n; // > Number.MAX_SAFE_INTEGER
  const largeCommission = 1_000_000_000n;
  const largePlatform = 500_000_000n;
  const grossTaxable = largeWorker + largeCommission + largePlatform;
  const gst = 1_621_295_865_853_380n;
  const grossWithGst = grossTaxable + gst;
  const tds = 180_143_985_094_820n;
  const netPayable = grossWithGst - tds;

  const chain = buildFullSixStageLedger({
    workerWagePaise: largeWorker,
    agencyCommissionPaise: largeCommission,
    platformFeePaise: largePlatform,
    workerFeePaise: 0n,
    grossTaxablePaise: grossTaxable,
    gstPaise: gst,
    grossWithGstPaise: grossWithGst,
    tdsPaise: tds,
    netPayablePaise: netPayable,
  });

  const verified = verifyEventLedgerChain(chain);
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.totals.workerWagePaise, largeWorker);
    assert.equal(verified.totals.netPayablePaise, netPayable);
  }
});

test('23. Conservation check rejects 1-paisa mismatch and non-zero workerFeePaise on append and verify', () => {
  const drifted = verifyPaiseConservation(makeBalancedFinancials({ netPayablePaise: 139201n }));
  assert.equal(drifted.ok, false);
  if (!drifted.ok) assert.equal(drifted.code, 'PAISE_CONSERVATION_VIOLATION');

  const feeViolation = verifyPaiseConservation(makeBalancedFinancials({ workerFeePaise: 1n }));
  assert.equal(feeViolation.ok, false);
  if (!feeViolation.ok) assert.equal(feeViolation.code, 'NON_ZERO_WORKER_FEE');

  assert.throws(
    () =>
      appendLedgerEvent([], {
        eventId: 'evt_bad_math',
        bookingId: 'bk_panindia_01',
        stage: 'invoice',
        occurredAtIso: '2026-12-30T21:00:00.000Z',
        actorId: 'usr_checker_01',
        metadata: {},
        financials: makeBalancedFinancials({ grossTaxablePaise: 120001n }),
      }),
    /PAISE_CONSERVATION_VIOLATION/
  );
});

test('24. Empty ledger fails closed deterministically on verifyEventLedgerChain', () => {
  const emptyRes = verifyEventLedgerChain([]);
  assert.equal(emptyRes.ok, false);
  if (!emptyRes.ok) {
    assert.equal(emptyRes.code, 'EMPTY_LEDGER');
  }
});
