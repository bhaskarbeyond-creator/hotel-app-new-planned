/**
 * Synthetic-only dry run: legacy Razorpay raw-byte verifier plus the mounted
 * GM25 RazorpayX settlement route. The persistence spy is NOT PostgreSQL.
 * No provider calls, environment credentials, network sockets or real payouts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { verifyRazorpayWebhookSignature } from './webhooks';
import {
  createGm25WebhookRoutes,
  GM25_RAZORPAYX_WEBHOOK_ROUTE,
  type WebhookSettlementPersistenceInput,
} from './gm25/gm25WebhookRoutes';

const NOW = 1_798_672_000_000;
const LARGE_PAISE = '9007199254740993';

function signingKey(): string {
  return crypto.randomBytes(32).toString('hex');
}

function sign(raw: Buffer, key: string): string {
  return crypto.createHmac('sha256', key).update(raw).digest('hex');
}

function body(overrides: Record<string, unknown> = {}): Buffer {
  return Buffer.from(JSON.stringify({
    provider: 'RAZORPAYX',
    eventId: 'evt_dry_run_01',
    eventType: 'PROVIDER_SETTLED',
    settlementId: 'stl_dry_run_01',
    payeeId: 'wrk_dry_run_01',
    utr_reference: 'UTR_DRY_RUN_0001',
    idempotency_key: 'idem_dry_run_00000001',
    disbursementRail: 'BANK_DBT_NEFT',
    amountPaise: LARGE_PAISE,
    workerFeePaise: '0',
    eventTimestampMs: NOW,
    ...overrides,
  }), 'utf8');
}

function fixture(configured = true) {
  const key = signingKey();
  const writes: WebhookSettlementPersistenceInput[] = [];
  const routes = createGm25WebhookRoutes({
    env: configured ? { RAZORPAYX_WEBHOOK_SECRET: key } : {},
    nowMs: () => NOW,
    requireRepository: true,
    repository: {
      async recordSettlementWebhook(entry) {
        writes.push(entry);
        return { ledgerEventId: 'dry_run_ledger_01' };
      },
    },
  });

  async function post(raw: Buffer, signature: string | null = sign(raw, key)) {
    const req = {
      method: 'POST',
      url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
      headers: signature === null ? {} : { 'x-razorpayx-signature': signature },
      rawBody: raw,
    } as unknown as IncomingMessage & { rawBody: Buffer };
    let status = 0;
    let responseText = '';
    const reply = {
      headersSent: false,
      writeHead(code: number) {
        status = code;
        reply.headersSent = true;
      },
      end(chunk: string | Buffer) {
        responseText = chunk.toString();
      },
    };
    assert.equal(await routes.handleRequest(req, reply as unknown as ServerResponse), true);
    assert.ok(status > 0);
    assert.equal(responseText.includes(key), false, 'synthetic signing key must not leak');
    return { status, json: JSON.parse(responseText) };
  }

  return { key, writes, post };
}

test('[RZP-DRY-01] legacy Razorpay HMAC authenticates original bytes only', () => {
  const key = signingKey();
  const other = signingKey();
  const raw = Buffer.from('{"event":"payout.processed","note":"synthetic ₹"}', 'utf8');
  const signature = sign(raw, key);
  assert.deepEqual(verifyRazorpayWebhookSignature(raw, signature, key),
    { status: 'VERIFIED', verified: true });
  for (const [candidate, sig] of [
    [raw, sign(raw, other)],
    [Buffer.concat([raw, Buffer.from(' ')]), signature],
    [raw, undefined],
    [raw, signature.slice(0, -1)],
  ] as const) {
    assert.equal(verifyRazorpayWebhookSignature(candidate, sig, key).status, 'INVALID');
  }
  assert.equal(verifyRazorpayWebhookSignature(raw, signature, undefined).status, 'UNCONFIGURED');
});

test('[RZP-DRY-02] real settlement handler rejects forged, missing and tampered HMAC before any write', async () => {
  const f = fixture();
  const raw = body();
  for (const [candidate, sig] of [
    [raw, sign(raw, signingKey())],
    [raw, null],
    [raw, 'bad'],
    [Buffer.concat([raw, Buffer.from(' ')]), sign(raw, f.key)],
  ] as const) {
    const rejected = await f.post(candidate, sig);
    assert.equal(rejected.status, 401);
    assert.equal(f.writes.length, 0);
  }
  const unconfigured = fixture(false);
  assert.equal((await unconfigured.post(raw)).status, 503);
  assert.equal(unconfigured.writes.length, 0);
  // Rejected deliveries must not poison a later authentic submission.
  assert.equal((await f.post(raw)).status, 200);
  assert.equal(f.writes.length, 1);
});

test('[RZP-DRY-03] signed replay is idempotent; mutated key and duplicate UTR conflict before persistence', async () => {
  const f = fixture();
  const raw = body();
  const first = await f.post(raw);
  assert.equal(first.status, 200);
  assert.equal(first.json.state, 'CONFIRMED_SETTLED');
  assert.equal(first.json.persisted, true);
  assert.equal(f.writes.length, 1);

  const replay = await f.post(raw);
  assert.equal(replay.status, 200);
  assert.equal(replay.json.disposition, 'IDEMPOTENT_REPLAY');
  assert.equal(replay.json.persisted, false);

  const mutated = await f.post(body({ amountPaise: '9007199254740994' }));
  assert.equal(mutated.status, 409);
  assert.equal(mutated.json.code, 'IDEMPOTENCY_PAYLOAD_CONFLICT');

  const duplicateUtr = await f.post(body({
    eventId: 'evt_dry_run_02',
    settlementId: 'stl_dry_run_02',
    idempotency_key: 'idem_dry_run_00000002',
  }));
  assert.equal(duplicateUtr.status, 409);
  assert.equal(duplicateUtr.json.code, 'UTR_REPLAY_CONFLICT');
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].envelope.amountPaise, 9007199254740993n);
  assert.equal(f.writes[0].envelope.utr_reference, 'UTR_DRY_RUN_0001');
});

test('[RZP-DRY-04] signed decimal paise remain exact BigInt; numeric, fractional and nonpositive amounts fail closed', async () => {
  const f = fixture();
  for (const invalid of [Number.MAX_SAFE_INTEGER + 1, '1.25', '0', '-1', '01', '1e3']) {
    const rejected = await f.post(body({ amountPaise: invalid }));
    assert.equal(rejected.status, 422);
    assert.equal(rejected.json.error, 'INVALID_AMOUNT_PAISE');
    assert.equal(f.writes.length, 0);
  }
  assert.equal((await f.post(body())).status, 200);
  assert.equal(f.writes.length, 1);
  assert.equal(typeof f.writes[0].envelope.amountPaise, 'bigint');
  assert.equal(f.writes[0].envelope.amountPaise, 9007199254740993n);
});

test('[RZP-DRY-05] nonzero or malformed worker fee and wallet rail never persist; direct bank DBT is fee-free', async () => {
  const f = fixture();
  for (const invalid of ['1', '150']) {
    const rejected = await f.post(body({ workerFeePaise: invalid }));
    assert.equal(rejected.status, 422);
    assert.equal(rejected.json.error, 'NON_ZERO_WORKER_FEE_FORBIDDEN');
  }
  for (const invalid of [0, '00', '-1', '0.0']) {
    const rejected = await f.post(body({ workerFeePaise: invalid }));
    assert.equal(rejected.status, 422);
    assert.equal(rejected.json.error, 'INVALID_WORKER_FEE_FORMAT');
  }
  const wallet = await f.post(body({ disbursementRail: 'PREPAID_WALLET' }));
  assert.equal(wallet.status, 422);
  assert.equal(wallet.json.error, 'ZERO_WALLET_INVARIANT_VIOLATION');
  assert.equal(f.writes.length, 0);
  assert.equal((await f.post(body())).status, 200);
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].envelope.workerFeePaise, 0n);
  assert.equal(f.writes[0].envelope.disbursementRail, 'BANK_DBT_NEFT');
});
