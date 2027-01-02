import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  GENESIS_LEDGER_PREV_HASH,
  type Gm25LedgerEventInput,
} from '../src/domain/gm25/gm25EventLedgerContract';
import {
  validatePublicContactSupportIntake,
  validatePublicHotelsDemoIntake,
} from '../src/domain/gm25/gm25PublicIntakeContract';
import {
  signWebhookPayloadHmacSha256,
  computeWebhookPayloadHash,
  validateAndNormalizeWebhookEnvelope,
  type NormalizedWebhookPayoutEnvelope,
} from '../src/domain/gm25/gm25WebhookIntakeContract';
import {
  GM25_PUBLIC_DEMO_ROUTE,
  createGm25PublicIntakeRoutes,
} from './gm25/gm25PublicIntakeRoutes';
import {
  GM25_RAZORPAYX_WEBHOOK_ROUTE,
  createGm25WebhookRoutes,
} from './gm25/gm25WebhookRoutes';
import {
  GM25_SQL_LITERALS,
  Gm25EventLedgerRepository,
  Gm25PgRepositoryError,
  Gm25PublicIntakeRepository,
  Gm25WebhookSettlementRepository,
  assertPgClientConfigured,
  createGm25PgRepositories,
  formatStrictPaiseString,
  parseStrictPaiseBigInt,
  type PgPoolLike,
  type PgPooledClient,
  type PgQueryResult,
  type PgQueryResultRow,
} from './gm25/gm25PgRepositories';

const NOW_MS = 1_798_700_000_000;
const TENANT_A = 'ten_grandbay_001';
const TENANT_B = 'ten_coastal_002';
const VALID_CSRF = 'csrf_pg_repos_test_token_0123456789';
const TEST_RL_SALT = 'rl_salt_pg_repos_0123456789abcdef';
const TEST_WH_SECRET = 'whsec_pg_repos_razorpayx_secret_001';

// ============================================================================
// Injectable In-Memory Fake PG Pool & Query Recorder (Supports TX & Error Hooks)
// ============================================================================

interface RecordedQuery {
  sql: string;
  values: readonly unknown[];
}

interface FakePgStore {
  demoRequests: Array<Record<string, unknown>>;
  supportTickets: Array<Record<string, unknown>>;
  settlements: Array<Record<string, unknown>>;
  settlementWebhooks: Array<Record<string, unknown>>;
  ledgerEntries: Array<Record<string, unknown>>;
}

class FakePgError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

class FakePgPool implements PgPoolLike {
  readonly queries: RecordedQuery[] = [];
  readonly store: FakePgStore = {
    demoRequests: [],
    supportTickets: [],
    settlements: [],
    settlementWebhooks: [],
    ledgerEntries: [],
  };

  nextErrorOnTable?: {
    matchSqlSubstring: string;
    error: Error;
  };
  forceCasZeroUpdate = false;
  txEvents: string[] = [];

  async query<R = PgQueryResultRow>(
    text: string,
    values: readonly unknown[] = []
  ): Promise<PgQueryResult<R>> {
    this.queries.push({ sql: text, values: [...values] });

    if (
      this.nextErrorOnTable &&
      text.includes(this.nextErrorOnTable.matchSqlSubstring)
    ) {
      const err = this.nextErrorOnTable.error;
      this.nextErrorOnTable = undefined;
      throw err;
    }

    const trimmed = text.trim();
    if (trimmed === 'BEGIN' || trimmed === 'COMMIT' || trimmed === 'ROLLBACK') {
      this.txEvents.push(trimmed);
      return { rows: [] as R[], rowCount: 0 };
    }
    if (trimmed === GM25_SQL_LITERALS.LOCK_WEBHOOK_IDENTITY) {
      return { rows: [] as R[], rowCount: 1 };
    }
    if (trimmed.startsWith("SELECT set_config('app.tenant_id'")) {
      this.txEvents.push(`RLS:${String(values[0])}`);
      return { rows: [{ set_config: values[0] } as unknown as R], rowCount: 1 };
    }

    // 1. Public Demo Requests
    if (trimmed.startsWith('INSERT INTO public.gm25_public_demo_requests')) {
      const row = {
        reference_id: values[0],
        tenant_id: values[1],
        destination: values[2],
        venue_name: values[3],
        city: values[4],
        corridor: values[5],
        contact_email_masked: values[6],
        shift_focus: values[7],
        estimated_headcount: values[8],
        rate_limit_bucket_key: values[9],
        created_at_ms: values[10],
      };
      this.store.demoRequests.push(row);
      return { rows: [{ reference_id: row.reference_id } as unknown as R], rowCount: 1 };
    }

    if (trimmed.includes('FROM public.gm25_public_demo_requests') && trimmed.includes('ORDER BY created_at_ms DESC')) {
      const tenantId = values[0];
      const limit = Number(values[1]);
      const matched = this.store.demoRequests
        .filter((r) => r.tenant_id === tenantId)
        .sort((a, b) => Number(b.created_at_ms) - Number(a.created_at_ms))
        .slice(0, limit);
      return { rows: matched as unknown as R[], rowCount: matched.length };
    }

    if (trimmed.includes('FROM public.gm25_public_demo_requests') && trimmed.includes('AND reference_id = $2')) {
      const matched = this.store.demoRequests.filter(
        (r) => r.tenant_id === values[0] && r.reference_id === values[1]
      );
      return { rows: matched.slice(0, 1) as unknown as R[], rowCount: matched.length ? 1 : 0 };
    }

    // 2. Public Support Tickets
    if (trimmed.startsWith('INSERT INTO public.gm25_public_support_tickets')) {
      const row = {
        reference_id: values[0],
        tenant_id: values[1],
        destination: values[2],
        channel: values[3],
        city: values[4],
        corridor: values[5],
        subject: values[6],
        message: values[7],
        reporter_email_masked: values[8],
        rate_limit_bucket_key: values[9],
        created_at_ms: values[10],
      };
      this.store.supportTickets.push(row);
      return { rows: [{ reference_id: row.reference_id } as unknown as R], rowCount: 1 };
    }

    if (trimmed.includes('FROM public.gm25_public_support_tickets') && trimmed.includes('AND reference_id = $2')) {
      const matched = this.store.supportTickets.filter(
        (r) => r.tenant_id === values[0] && r.reference_id === values[1]
      );
      return { rows: matched.slice(0, 1) as unknown as R[], rowCount: matched.length ? 1 : 0 };
    }

    // 3. Settlement Webhooks & CAS Settlements
    if (trimmed.includes('FROM public.gm25_settlement_webhooks')) {
      const [tenantId, idemKey, utrRef] = values;
      const matched = this.store.settlementWebhooks.filter(
        (r) =>
          r.tenant_id === tenantId &&
          (r.idempotency_key === idemKey || String(r.utr_reference).trim().toUpperCase() === utrRef)
      );
      return { rows: matched.slice(0, 2) as unknown as R[], rowCount: matched.length };
    }

    if (trimmed.includes('FROM public.gm25_settlements')) {
      const [tenantId, settlementId] = values;
      const matched = this.store.settlements.filter(
        (r) => r.tenant_id === tenantId && r.settlement_id === settlementId
      );
      return { rows: matched.slice(0, 1) as unknown as R[], rowCount: matched.length ? 1 : 0 };
    }

    if (trimmed.startsWith('INSERT INTO public.gm25_settlements')) {
      const [
        tenant_id,
        settlement_id,
        payee_id,
        disbursement_rail,
        amount_paise,
        worker_fee_paise,
        utr_reference,
        state,
        updated_at_ms,
      ] = values;
      const dup = this.store.settlements.find(
        (r) => r.tenant_id === tenant_id && r.settlement_id === settlement_id
      );
      if (dup) {
        return { rows: [] as R[], rowCount: 0 };
      }
      const row = {
        tenant_id,
        settlement_id,
        payee_id,
        disbursement_rail,
        amount_paise,
        worker_fee_paise,
        utr_reference,
        state,
        version: 1,
        updated_at_ms,
      };
      this.store.settlements.push(row);
      return {
        rows: [{ settlement_id, state, version: 1 } as unknown as R],
        rowCount: 1,
      };
    }

    if (trimmed.startsWith('UPDATE public.gm25_settlements')) {
      if (this.forceCasZeroUpdate) {
        this.forceCasZeroUpdate = false;
        return { rows: [] as R[], rowCount: 0 };
      }
      const [
        state,
        utr_reference,
        disbursement_rail,
        amount_paise,
        worker_fee_paise,
        updated_at_ms,
        tenant_id,
        settlement_id,
        expectedVersion,
      ] = values;
      const target = this.store.settlements.find(
        (r) =>
          r.tenant_id === tenant_id &&
          r.settlement_id === settlement_id &&
          Number(r.version) === Number(expectedVersion)
      );
      if (!target) {
        return { rows: [] as R[], rowCount: 0 };
      }
      target.state = state;
      target.utr_reference = utr_reference;
      target.disbursement_rail = disbursement_rail;
      target.amount_paise = amount_paise;
      target.worker_fee_paise = worker_fee_paise;
      target.updated_at_ms = updated_at_ms;
      target.version = Number(target.version) + 1;
      return {
        rows: [
          {
            settlement_id: target.settlement_id,
            state: target.state,
            version: target.version,
          } as unknown as R,
        ],
        rowCount: 1,
      };
    }

    if (trimmed.startsWith('INSERT INTO public.gm25_settlement_webhooks')) {
      const [
        ledger_event_id,
        tenant_id,
        provider,
        event_id,
        event_type,
        settlement_id,
        payee_id,
        utr_reference,
        idempotency_key,
        disbursement_rail,
        amount_paise,
        worker_fee_paise,
        payload_hash,
        state,
        last_event_id,
        provider_reason,
        event_timestamp_ms,
        updated_at_ms,
      ] = values;
      const row = {
        ledger_event_id,
        tenant_id,
        provider,
        event_id,
        event_type,
        settlement_id,
        payee_id,
        utr_reference,
        idempotency_key,
        disbursement_rail,
        amount_paise,
        worker_fee_paise,
        payload_hash,
        state,
        last_event_id,
        provider_reason,
        event_timestamp_ms,
        updated_at_ms,
      };
      this.store.settlementWebhooks.push(row);
      return {
        rows: [{ ledger_event_id } as unknown as R],
        rowCount: 1,
      };
    }

    // 4. Append-only Event Ledger
    if (trimmed.includes('FROM public.gm25_event_ledger') && trimmed.includes('ORDER BY seq DESC')) {
      const [tenantId, bookingId] = values;
      const matched = this.store.ledgerEntries
        .filter((r) => r.tenant_id === tenantId && r.booking_id === bookingId)
        .sort((a, b) => Number(b.seq) - Number(a.seq));
      return { rows: matched.slice(0, 1) as unknown as R[], rowCount: matched.length ? 1 : 0 };
    }

    if (trimmed.startsWith('INSERT INTO public.gm25_event_ledger')) {
      const [
        tenant_id,
        seq,
        event_id,
        booking_id,
        stage,
        occurred_at_iso,
        actor_id,
        metadata_json,
        worker_wage_paise,
        agency_commission_paise,
        platform_fee_paise,
        worker_fee_paise,
        gross_taxable_paise,
        gst_paise,
        gross_with_gst_paise,
        tds_paise,
        net_payable_paise,
        payload_hash,
        prev_hash,
        entry_hash,
      ] = values;

      const seqConflict = this.store.ledgerEntries.find(
        (r) =>
          (r.tenant_id === tenant_id && r.booking_id === booking_id && Number(r.seq) === Number(seq)) ||
          (r.tenant_id === tenant_id && r.event_id === event_id)
      );
      if (seqConflict) {
        throw new FakePgError('23505', 'duplicate key value violates unique constraint');
      }

      const row = {
        tenant_id,
        seq,
        event_id,
        booking_id,
        stage,
        occurred_at_iso,
        actor_id,
        metadata_json,
        worker_wage_paise,
        agency_commission_paise,
        platform_fee_paise,
        worker_fee_paise,
        gross_taxable_paise,
        gst_paise,
        gross_with_gst_paise,
        tds_paise,
        net_payable_paise,
        payload_hash,
        prev_hash,
        entry_hash,
      };
      this.store.ledgerEntries.push(row);
      return { rows: [row as unknown as R], rowCount: 1 };
    }

    if (trimmed.includes('FROM public.gm25_event_ledger') && trimmed.includes('ORDER BY seq ASC')) {
      const [tenantId, bookingId] = values;
      const matched = this.store.ledgerEntries
        .filter((r) => r.tenant_id === tenantId && r.booking_id === bookingId)
        .sort((a, b) => Number(a.seq) - Number(b.seq));
      return { rows: matched as unknown as R[], rowCount: matched.length };
    }

    throw new Error(`Unexpected SQL in FakePgPool: ${trimmed}`);
  }

  async connect(): Promise<PgPooledClient> {
    const self = this;
    return {
      query<R = PgQueryResultRow>(
        text: string,
        values?: readonly unknown[]
      ) {
        return self.query<R>(text, values);
      },
      release() {
        self.txEvents.push('RELEASE');
      },
    };
  }
}

function makeNormalizedEnvelope(
  overrides: Record<string, unknown> = {}
): NormalizedWebhookPayoutEnvelope {
  const res = validateAndNormalizeWebhookEnvelope({
    provider: 'RAZORPAYX',
    eventId: 'evt_pg_001',
    eventType: 'PROVIDER_ACK_QUEUED',
    settlementId: 'stl_pg_001',
    payeeId: 'wrk_pg_001',
    utr_reference: 'UTR_PG_20261230_001',
    idempotency_key: 'gm25_pg_idem_00000000000001',
    disbursementRail: 'BANK_DBT_IMPS',
    amountPaise: '250000',
    workerFeePaise: '0',
    eventTimestampMs: NOW_MS - 1_000,
    ...overrides,
  });
  assert.equal(res.ok, true);
  return res.envelope;
}

function makeLedgerInput(
  overrides: Partial<Gm25LedgerEventInput> = {}
): Gm25LedgerEventInput {
  return {
    eventId: 'led_evt_001',
    bookingId: 'bk_pg_001',
    stage: 'dispatch',
    occurredAtIso: '2026-12-30T10:00:00.000Z',
    actorId: 'usr_mgr_01',
    metadata: { city: 'MUMBAI', note: 'Shift confirmed' },
    financials: {
      workerWagePaise: 100_000n,
      agencyCommissionPaise: 15_000n,
      platformFeePaise: 5_000n,
      workerFeePaise: 0n,
      grossTaxablePaise: 120_000n,
      gstPaise: 21_600n,
      grossWithGstPaise: 141_600n,
      tdsPaise: 2_400n,
      netPayablePaise: 139_200n,
    },
    ...overrides,
  };
}

// ============================================================================
// Tests 01-21
// ============================================================================

test('01. Null or missing PG pool fails closed with 503 DB_UNCONFIGURED across all 3 repositories', async () => {
  assert.throws(
    () => assertPgClientConfigured(null),
    (err) => err instanceof Gm25PgRepositoryError && err.status === 503 && err.code === 'DB_UNCONFIGURED'
  );

  const repos = createGm25PgRepositories(undefined, { tenantId: TENANT_A });
  assert.equal(repos.publicIntake.isConfigured(), false);
  assert.equal(repos.webhookSettlement.isConfigured(), false);
  assert.equal(repos.eventLedger.isConfigured(), false);

  const demoValidated = validatePublicHotelsDemoIntake({
    payload: {
      venueName: 'Bayfront Hotel',
      city: 'KOCHI',
      contactEmail: 'ops@bayfront.in',
      shiftFocus: 'Evening stewards',
    },
    csrfToken: VALID_CSRF,
    clientIp: '203.0.113.10',
    nowMs: NOW_MS,
    bucketSalt: TEST_RL_SALT,
  });
  assert.equal(demoValidated.ok, true);

  await assert.rejects(
    () => repos.publicIntake.saveDemoRequest(demoValidated.data, demoValidated.maskedLogProjection),
    (err) => err instanceof Gm25PgRepositoryError && err.status === 503 && err.code === 'DB_UNCONFIGURED'
  );

  const env = makeNormalizedEnvelope();
  await assert.rejects(
    () =>
      repos.webhookSettlement.recordSettlementWebhook({
        envelope: env,
        nextState: 'PENDING PROVIDER CONFIRMATION',
        receivedAtMs: NOW_MS,
      }),
    (err) => err instanceof Gm25PgRepositoryError && err.status === 503 && err.code === 'DB_UNCONFIGURED'
  );

  await assert.rejects(
    () => repos.eventLedger.appendEntry({ tenantId: TENANT_A, input: makeLedgerInput() }),
    (err) => err instanceof Gm25PgRepositoryError && err.status === 503 && err.code === 'DB_UNCONFIGURED'
  );
});

test('02. All SQL literals use pure $1..$n placeholders with zero string interpolation', () => {
  for (const [key, sql] of Object.entries(GM25_SQL_LITERALS)) {
    assert.equal(sql.includes('${'), false, `${key} must not contain template interpolation`);
    if (key.includes('INSERT') || key.includes('UPDATE') || key.includes('SELECT')) {
      assert.equal(sql.includes('$1'), true, `${key} must use parameterized $1 placeholder`);
    }
  }
});

test('03. Adversarial SQL injection payloads remain strictly bound as $1..$n parameters', async () => {
  const fakePool = new FakePgPool();
  const repo = new Gm25PublicIntakeRepository(fakePool, {
    tenantId: TENANT_A,
    nowMs: () => NOW_MS,
    generateId: () => 'demo_sqli_test_01',
  });

  const sqliText = "Royal Hotel'; DROP TABLE gm25_event_ledger; --";
  const validated = validatePublicHotelsDemoIntake({
    payload: {
      venueName: sqliText,
      city: 'JAIPUR',
      contactEmail: 'gm@royalpalace.in',
      shiftFocus: "Banquet ops'; DELETE FROM public.gm25_settlements; --",
    },
    csrfToken: VALID_CSRF,
    clientIp: '198.51.100.7',
    nowMs: NOW_MS,
    bucketSalt: TEST_RL_SALT,
  });
  assert.equal(validated.ok, true);

  const saved = await repo.saveDemoRequest(validated.data, validated.maskedLogProjection);
  assert.equal(saved.referenceId, 'demo_sqli_test_01');

  const insertQuery = fakePool.queries.find((q) =>
    q.sql.includes('INSERT INTO public.gm25_public_demo_requests')
  );
  assert.ok(insertQuery);
  assert.equal(insertQuery.sql.includes('DROP TABLE'), false);
  assert.equal(insertQuery.sql.includes('DELETE FROM'), false);
  assert.equal(insertQuery.values[3], sqliText);
});

test('04. Mandatory tenant_id validation rejects empty, wildcard, and SQLi tenant IDs before DB access', async () => {
  const fakePool = new FakePgPool();
  const repos = createGm25PgRepositories(fakePool);

  for (const badTenant of ['', '  ', 'all', 'global', '*', "ten_1'; DROP TABLE x;--", undefined]) {
    await assert.rejects(
      () => repos.eventLedger.getBookingLedgerChain({ tenantId: badTenant as string, bookingId: 'bk_100' }),
      (err) => err instanceof Gm25PgRepositoryError && err.status === 400 && err.code === 'INVALID_TENANT_ID'
    );
    await assert.rejects(
      () =>
        repos.webhookSettlement.recordSettlementWebhook({
          tenantId: badTenant as string,
          envelope: makeNormalizedEnvelope(),
          nextState: 'PENDING PROVIDER CONFIRMATION',
          receivedAtMs: NOW_MS,
        }),
      (err) => err instanceof Gm25PgRepositoryError && err.status === 400 && err.code === 'INVALID_TENANT_ID'
    );
  }
  assert.equal(fakePool.queries.length, 0);
});

test('05. Mandatory tenant_id scoping isolates public intake & ledger records across tenants', async () => {
  const fakePool = new FakePgPool();
  const intakeRepo = new Gm25PublicIntakeRepository(fakePool, {
    nowMs: () => NOW_MS,
    generateId: (p) => `${p}_iso_01`,
  });

  const demo = validatePublicHotelsDemoIntake({
    payload: {
      venueName: 'Bay Convention Suites',
      city: 'VISAKHAPATNAM',
      contactEmail: 'ops@baycon.in',
      shiftFocus: 'Banquet runners and stewards',
    },
    csrfToken: VALID_CSRF,
    clientIp: '203.0.113.9',
    nowMs: NOW_MS,
    bucketSalt: TEST_RL_SALT,
  });
  assert.equal(demo.ok, true);

  await intakeRepo.saveDemoRequest(demo.data, demo.maskedLogProjection, TENANT_A);

  const tenantARows = await intakeRepo.listDemoRequestsByTenant({ tenantId: TENANT_A });
  const tenantBRows = await intakeRepo.listDemoRequestsByTenant({ tenantId: TENANT_B });
  const tenantBLookup = await intakeRepo.getDemoRequestByReference({
    tenantId: TENANT_B,
    referenceId: 'demo_iso_01',
  });

  assert.equal(tenantARows.length, 1);
  assert.equal(tenantARows[0].contactEmailMasked, 'o***@b***.in');
  assert.equal(tenantBRows.length, 0);
  assert.equal(tenantBLookup, null);
});

test('06. Support ticket persistence stores & fetches masked contact cleanly within tenant scope', async () => {
  const fakePool = new FakePgPool();
  const repo = new Gm25PublicIntakeRepository(fakePool, {
    tenantId: TENANT_A,
    nowMs: () => NOW_MS,
    generateId: () => 'sup_ref_001',
  });

  const sup = validatePublicContactSupportIntake({
    payload: {
      channel: 'WORKER_ZERO_FEE_HELPLINE',
      city: 'HYDERABAD',
      subject: 'Verify direct bank DBT status',
      message: 'Confirming bank UTR receipt with zero platform deduction from worker wage.',
      reporterEmail: 'Support.Desk@HotelPartner.in',
    },
    csrfToken: VALID_CSRF,
    clientIp: '203.0.113.21',
    nowMs: NOW_MS,
    bucketSalt: TEST_RL_SALT,
  });
  assert.equal(sup.ok, true);

  const saved = await repo.saveSupportTicket(sup.data, sup.maskedLogProjection);
  assert.equal(saved.referenceId, 'sup_ref_001');

  const found = await repo.getSupportTicketByReference({
    tenantId: TENANT_A,
    referenceId: 'sup_ref_001',
  });
  assert.ok(found);
  assert.equal(found.channel, 'WORKER_ZERO_FEE_HELPLINE');
  assert.equal(found.reporterEmailMasked, 's***@h***.in');
  assert.equal(
    await repo.getSupportTicketByReference({ tenantId: TENANT_B, referenceId: 'sup_ref_001' }),
    null
  );
});

test('07. WebhookSettlementRepository creates PENDING PROVIDER CONFIRMATION settlement then advances via CAS', async () => {
  const fakePool = new FakePgPool();
  const repo = new Gm25WebhookSettlementRepository(fakePool, {
    tenantId: TENANT_A,
    setTenantRlsContext: true,
    generateId: (() => {
      let idx = 0;
      return () => `wh_evt_${++idx}`;
    })(),
  });

  // Step 1: PROVIDER_ACK_QUEUED -> stays PENDING PROVIDER CONFIRMATION at version 1
  const ackEnv = makeNormalizedEnvelope({
    eventId: 'evt_ack_01',
    eventType: 'PROVIDER_ACK_QUEUED',
    idempotency_key: 'gm25_pg_idem_ack_00000000001',
    utr_reference: 'UTR_ACK_20261230_01',
  });
  const res1 = await repo.recordSettlementWebhook({
    envelope: ackEnv,
    nextState: 'PENDING PROVIDER CONFIRMATION',
    receivedAtMs: NOW_MS,
  });
  assert.equal(res1.disposition, 'ACCEPTED_NEW');
  assert.equal(res1.state, 'PENDING PROVIDER CONFIRMATION');
  assert.equal(res1.version, 1);
  assert.equal(fakePool.txEvents.includes(`RLS:${TENANT_A}`), true);

  // Step 2: PROVIDER_SETTLED -> advances via optimistic CAS to CONFIRMED_SETTLED (version 2)
  const settledEnv = makeNormalizedEnvelope({
    eventId: 'evt_settle_02',
    eventType: 'PROVIDER_SETTLED',
    idempotency_key: 'gm25_pg_idem_settle_000000002',
    utr_reference: 'UTR_SET_20261230_02',
  });
  const res2 = await repo.recordSettlementWebhook({
    envelope: settledEnv,
    nextState: 'CONFIRMED_SETTLED',
    receivedAtMs: NOW_MS + 5_000,
  });
  assert.equal(res2.disposition, 'ACCEPTED_NEW');
  assert.equal(res2.state, 'CONFIRMED_SETTLED');
  assert.equal(res2.version, 2);

  const fetched = await repo.getSettlementById({
    tenantId: TENANT_A,
    settlementId: 'stl_pg_001',
  });
  assert.ok(fetched);
  assert.equal(fetched.state, 'CONFIRMED_SETTLED');
  assert.equal(fetched.version, 2);
  assert.equal(fetched.workerFeePaise, 0n);
});

test('08. Idempotent webhook replay returns IDEMPOTENT_REPLAY with zero duplicate DB writes', async () => {
  const fakePool = new FakePgPool();
  const repo = new Gm25WebhookSettlementRepository(fakePool, {
    tenantId: TENANT_A,
    generateId: () => 'wh_evt_once',
  });

  const env = makeNormalizedEnvelope({
    eventType: 'PROVIDER_SETTLED',
    idempotency_key: 'gm25_pg_idem_replay_00000001',
    utr_reference: 'UTR_REPLAY_20261230_01',
  });

  const first = await repo.recordSettlementWebhook({
    envelope: env,
    nextState: 'CONFIRMED_SETTLED',
    receivedAtMs: NOW_MS,
  });
  assert.equal(first.disposition, 'ACCEPTED_NEW');
  assert.equal(fakePool.store.settlementWebhooks.length, 1);

  const queryCountBeforeReplay = fakePool.queries.length;
  const replay = await repo.recordSettlementWebhook({
    envelope: env,
    nextState: 'CONFIRMED_SETTLED',
    receivedAtMs: NOW_MS + 1_000,
  });
  assert.equal(replay.disposition, 'IDEMPOTENT_REPLAY');
  assert.equal(replay.ledgerEventId, 'wh_evt_once');
  assert.equal(fakePool.store.settlementWebhooks.length, 1);
  const queriesDuringReplay = fakePool.queries.slice(queryCountBeforeReplay);
  assert.equal(
    queriesDuringReplay.some((q) => q.sql.includes('INSERT') || q.sql.includes('UPDATE')),
    false
  );
});

test('09. Conflicting webhook payload for same idempotency_key or utr_reference fails with 409 CONFLICT', async () => {
  const fakePool = new FakePgPool();
  const repo = new Gm25WebhookSettlementRepository(fakePool, { tenantId: TENANT_A });

  const env1 = makeNormalizedEnvelope({
    eventType: 'PROVIDER_SETTLED',
    amountPaise: '250000',
    idempotency_key: 'gm25_pg_idem_conflict_000001',
    utr_reference: 'UTR_CONF_20261230_01',
  });
  await repo.recordSettlementWebhook({
    envelope: env1,
    nextState: 'CONFIRMED_SETTLED',
    receivedAtMs: NOW_MS,
  });

  // Same idempotency_key, mutated amountPaise
  const envConflictKey = makeNormalizedEnvelope({
    eventType: 'PROVIDER_SETTLED',
    amountPaise: '390000',
    idempotency_key: 'gm25_pg_idem_conflict_000001',
    utr_reference: 'UTR_CONF_20261230_01',
  });
  await assert.rejects(
    () =>
      repo.recordSettlementWebhook({
        envelope: envConflictKey,
        nextState: 'CONFIRMED_SETTLED',
        receivedAtMs: NOW_MS + 100,
      }),
    (err) => err instanceof Gm25PgRepositoryError && err.status === 409 && err.code === 'PAYLOAD_FINGERPRINT_MISMATCH'
  );

  // New idempotency_key reusing existing utr_reference
  const envConflictUtr = makeNormalizedEnvelope({
    eventType: 'PROVIDER_SETTLED',
    amountPaise: '250000',
    idempotency_key: 'gm25_pg_idem_conflict_000002',
    utr_reference: 'UTR_CONF_20261230_01',
  });
  await assert.rejects(
    () =>
      repo.recordSettlementWebhook({
        envelope: envConflictUtr,
        nextState: 'CONFIRMED_SETTLED',
        receivedAtMs: NOW_MS + 200,
      }),
    (err) => err instanceof Gm25PgRepositoryError && err.status === 409 && err.code === 'DUPLICATE_UTR'
  );
});

test('10. Optimistic CAS version conflict and PG SQLSTATE 23505 map deterministically to 409 CONFLICT', async () => {
  const fakePool = new FakePgPool();
  const repo = new Gm25WebhookSettlementRepository(fakePool, { tenantId: TENANT_A });

  await repo.recordSettlementWebhook({
    envelope: makeNormalizedEnvelope({
      eventType: 'PROVIDER_ACK_QUEUED',
      idempotency_key: 'gm25_pg_idem_cas_0000000001',
      utr_reference: 'UTR_CAS_01',
    }),
    nextState: 'PENDING PROVIDER CONFIRMATION',
    receivedAtMs: NOW_MS,
  });

  // Simulate concurrent writer bumping version before UPDATE executes
  fakePool.forceCasZeroUpdate = true;
  await assert.rejects(
    () =>
      repo.recordSettlementWebhook({
        envelope: makeNormalizedEnvelope({
          eventType: 'PROVIDER_SETTLED',
          idempotency_key: 'gm25_pg_idem_cas_0000000002',
          utr_reference: 'UTR_CAS_02',
        }),
        nextState: 'CONFIRMED_SETTLED',
        receivedAtMs: NOW_MS + 50,
      }),
    (err) => err instanceof Gm25PgRepositoryError && err.status === 409 && err.code === 'CONFLICT'
  );

  // Verify transaction rolled back cleanly
  assert.equal(fakePool.txEvents.includes('ROLLBACK'), true);

  // Also test PG SQLSTATE 23505 mapping
  fakePool.nextErrorOnTable = {
    matchSqlSubstring: 'INSERT INTO public.gm25_settlement_webhooks',
    error: new FakePgError('23505', 'unique_violation'),
  };
  await assert.rejects(
    () =>
      repo.recordSettlementWebhook({
        envelope: makeNormalizedEnvelope({
          eventType: 'PROVIDER_SETTLED',
          idempotency_key: 'gm25_pg_idem_cas_0000000003',
          utr_reference: 'UTR_CAS_03',
        }),
        nextState: 'CONFIRMED_SETTLED',
        receivedAtMs: NOW_MS + 100,
      }),
    (err) => err instanceof Gm25PgRepositoryError && err.status === 409 && err.code === 'CONFLICT'
  );
});

test('11. Terminal settlement conflict (CONFIRMED_SETTLED -> FAILED_REVERSED) rejects with 409 CONFLICT', async () => {
  const fakePool = new FakePgPool();
  const repo = new Gm25WebhookSettlementRepository(fakePool, { tenantId: TENANT_A });

  await repo.recordSettlementWebhook({
    envelope: makeNormalizedEnvelope({
      eventType: 'PROVIDER_SETTLED',
      idempotency_key: 'gm25_pg_idem_term_000000001',
      utr_reference: 'UTR_TERM_01',
    }),
    nextState: 'CONFIRMED_SETTLED',
    receivedAtMs: NOW_MS,
  });

  await assert.rejects(
    () =>
      repo.recordSettlementWebhook({
        envelope: makeNormalizedEnvelope({
          eventType: 'PROVIDER_FAILED',
          idempotency_key: 'gm25_pg_idem_term_000000002',
          utr_reference: 'UTR_TERM_02',
        }),
        nextState: 'FAILED_REVERSED',
        receivedAtMs: NOW_MS + 100,
      }),
    (err) => err instanceof Gm25PgRepositoryError && err.status === 409 && err.code === 'CONFLICT'
  );
});

test('12. Non-zero workerFeePaise and wallet rail fail closed with 422 before SQL execution', async () => {
  const fakePool = new FakePgPool();
  const repo = new Gm25WebhookSettlementRepository(fakePool, { tenantId: TENANT_A });

  const tamperedWorkerFee = {
    ...makeNormalizedEnvelope(),
    workerFeePaise: 500n,
  } as unknown as NormalizedWebhookPayoutEnvelope;

  await assert.rejects(
    () =>
      repo.recordSettlementWebhook({
        envelope: tamperedWorkerFee,
        nextState: 'PENDING PROVIDER CONFIRMATION',
        receivedAtMs: NOW_MS,
      }),
    (err) =>
      err instanceof Gm25PgRepositoryError &&
      err.status === 422 &&
      err.code === 'NON_ZERO_WORKER_FEE_FORBIDDEN'
  );

  const walletRailEnv = {
    ...makeNormalizedEnvelope(),
    disbursementRail: 'WORKER_WALLET',
  } as unknown as NormalizedWebhookPayoutEnvelope;

  await assert.rejects(
    () =>
      repo.recordSettlementWebhook({
        envelope: walletRailEnv,
        nextState: 'PENDING PROVIDER CONFIRMATION',
        receivedAtMs: NOW_MS,
      }),
    (err) =>
      err instanceof Gm25PgRepositoryError &&
      err.status === 422 &&
      err.code === 'ZERO_WALLET_INVARIANT_VIOLATION'
  );

  assert.equal(fakePool.queries.length, 0);
});

test('13. BigInt decimal-string paise parser preserves > Number.MAX_SAFE_INTEGER precision and rejects floats', () => {
  const hugePaiseStr = '9007199254740993999';
  const parsed = parseStrictPaiseBigInt(hugePaiseStr, 'amountPaise');
  assert.equal(parsed, 9007199254740993999n);
  assert.equal(formatStrictPaiseString(parsed, 'amountPaise'), hugePaiseStr);

  for (const invalid of ['9223372036854775808', '125.50', '100.00', '-10', '1e6', '01', '', 1500, NaN, null]) {
    assert.throws(
      () => parseStrictPaiseBigInt(invalid, 'amountPaise'),
      (err) =>
        err instanceof Gm25PgRepositoryError &&
        err.status === 422 &&
        err.code === 'INVALID_PAISE_AMOUNT'
    );
  }
});

test('14. Settlement & ledger reads preserve huge BigInt amounts > MAX_SAFE_INTEGER end-to-end', async () => {
  const fakePool = new FakePgPool();
  const repos = createGm25PgRepositories(fakePool, { tenantId: TENANT_A });

  const hugeStr = '9007199254740995123';
  const env = makeNormalizedEnvelope({
    amountPaise: hugeStr,
    eventType: 'PROVIDER_SETTLED',
    idempotency_key: 'gm25_pg_idem_huge_000000001',
    utr_reference: 'UTR_HUGE_01',
  });
  await repos.webhookSettlement.recordSettlementWebhook({
    envelope: env,
    nextState: 'CONFIRMED_SETTLED',
    receivedAtMs: NOW_MS,
  });

  const fetched = await repos.webhookSettlement.getSettlementById({
    tenantId: TENANT_A,
    settlementId: 'stl_pg_001',
  });
  assert.ok(fetched);
  assert.equal(fetched.amountPaise, 9007199254740995123n);
  assert.equal(fetched.amountPaise.toString(10), hugeStr);

  const wage = 9007199254740995000n;
  const comm = 100000000000000000n;
  const fee = 20000000000000000n;
  const taxable = wage + comm + fee;
  const gst = 50000000000000000n;
  const withGst = taxable + gst;
  const tds = 10000000000000000n;
  const net = withGst - tds;

  await repos.eventLedger.appendEntry({
    tenantId: TENANT_A,
    input: makeLedgerInput({
      eventId: 'led_huge_01',
      bookingId: 'bk_huge_01',
      financials: {
        workerWagePaise: wage,
        agencyCommissionPaise: comm,
        platformFeePaise: fee,
        workerFeePaise: 0n,
        grossTaxablePaise: taxable,
        gstPaise: gst,
        grossWithGstPaise: withGst,
        tdsPaise: tds,
        netPayablePaise: net,
      },
    }),
  });

  const verify = await repos.eventLedger.verifyBookingLedger({
    tenantId: TENANT_A,
    bookingId: 'bk_huge_01',
  });
  assert.equal(verify.ok, true);
  if (verify.ok) {
    assert.equal(verify.totals.netPayablePaise, net);
  }
});

test('15. EventLedgerRepository appends hash-chained entries in monotonic order and verifies integrity', async () => {
  const fakePool = new FakePgPool();
  const ledgerRepo = new Gm25EventLedgerRepository(fakePool);

  const e1 = await ledgerRepo.appendEntry({
    tenantId: TENANT_A,
    input: makeLedgerInput({ eventId: 'evt_c_01', bookingId: 'bk_chain_01', stage: 'dispatch' }),
  });
  const e2 = await ledgerRepo.appendEntry({
    tenantId: TENANT_A,
    expectedHeadSeq: 1,
    input: makeLedgerInput({
      eventId: 'evt_c_02',
      bookingId: 'bk_chain_01',
      stage: 'attendance',
      occurredAtIso: '2026-12-30T11:00:00.000Z',
    }),
  });
  const e3 = await ledgerRepo.appendEntry({
    tenantId: TENANT_A,
    expectedHeadSeq: 2,
    input: makeLedgerInput({
      eventId: 'evt_c_03',
      bookingId: 'bk_chain_01',
      stage: 'settlement',
      occurredAtIso: '2026-12-30T18:00:00.000Z',
    }),
  });

  assert.equal(e1.seq, 1);
  assert.equal(e1.prevHash, GENESIS_LEDGER_PREV_HASH);
  assert.equal(e2.seq, 2);
  assert.equal(e2.prevHash, e1.entryHash);
  assert.equal(e3.seq, 3);
  assert.equal(e3.prevHash, e2.entryHash);

  const chain = await ledgerRepo.getBookingLedgerChain({
    tenantId: TENANT_A,
    bookingId: 'bk_chain_01',
  });
  assert.equal(chain.length, 3);
  assert.deepEqual(
    chain.map((e) => e.stage),
    ['dispatch', 'attendance', 'settlement']
  );

  const verified = await ledgerRepo.verifyBookingLedger({
    tenantId: TENANT_A,
    bookingId: 'bk_chain_01',
  });
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.headSeq, 3);
    assert.equal(verified.headHash, e3.entryHash);
    assert.equal(verified.totals.netPayablePaise, 139_200n * 3n);
  }
});

test('16. EventLedgerRepository maps expectedHeadSeq CAS mismatch & duplicate eventId 23505 to 409 CONFLICT', async () => {
  const fakePool = new FakePgPool();
  const ledgerRepo = new Gm25EventLedgerRepository(fakePool);

  await ledgerRepo.appendEntry({
    tenantId: TENANT_A,
    input: makeLedgerInput({ eventId: 'evt_cas_01', bookingId: 'bk_cas_01' }),
  });

  // Wrong expectedHeadSeq (stale caller still thinks head is 0)
  await assert.rejects(
    () =>
      ledgerRepo.appendEntry({
        tenantId: TENANT_A,
        expectedHeadSeq: 0,
        input: makeLedgerInput({ eventId: 'evt_cas_02', bookingId: 'bk_cas_01' }),
      }),
    (err) => err instanceof Gm25PgRepositoryError && err.status === 409 && err.code === 'CONFLICT'
  );

  // Duplicate eventId triggers 23505 unique constraint -> 409 CONFLICT
  await assert.rejects(
    () =>
      ledgerRepo.appendEntry({
        tenantId: TENANT_A,
        expectedHeadSeq: 1,
        input: makeLedgerInput({ eventId: 'evt_cas_01', bookingId: 'bk_cas_01' }),
      }),
    (err) => err instanceof Gm25PgRepositoryError && err.status === 409 && err.code === 'CONFLICT'
  );
});

test('17. EventLedgerRepository rejects non-zero workerFeePaise and broken paise conservation with 422 before SQL', async () => {
  const fakePool = new FakePgPool();
  const ledgerRepo = new Gm25EventLedgerRepository(fakePool);

  const nonZeroWorkerFeeInput = makeLedgerInput({
    financials: {
      workerWagePaise: 100_000n,
      agencyCommissionPaise: 10_000n,
      platformFeePaise: 5_000n,
      workerFeePaise: 100n,
      grossTaxablePaise: 115_000n,
      gstPaise: 20_700n,
      grossWithGstPaise: 135_700n,
      tdsPaise: 2_300n,
      netPayablePaise: 133_400n,
    },
  });

  await assert.rejects(
    () => ledgerRepo.appendEntry({ tenantId: TENANT_A, input: nonZeroWorkerFeeInput }),
    (err) =>
      err instanceof Gm25PgRepositoryError &&
      err.status === 422 &&
      err.code === 'NON_ZERO_WORKER_FEE_FORBIDDEN'
  );

  const unbalancedInput = makeLedgerInput({
    financials: {
      workerWagePaise: 100_000n,
      agencyCommissionPaise: 10_000n,
      platformFeePaise: 5_000n,
      workerFeePaise: 0n,
      grossTaxablePaise: 115_000n,
      gstPaise: 20_700n,
      grossWithGstPaise: 135_700n,
      tdsPaise: 2_300n,
      netPayablePaise: 999_999n,
    },
  });

  await assert.rejects(
    () => ledgerRepo.appendEntry({ tenantId: TENANT_A, input: unbalancedInput }),
    (err) =>
      err instanceof Gm25PgRepositoryError &&
      err.status === 422 &&
      err.code === 'PAISE_CONSERVATION_VIOLATION'
  );

  assert.equal(fakePool.queries.length, 0);
});

test('18. Empty / missing rows across all repositories return clean nulls, empty arrays, or EMPTY_LEDGER', async () => {
  const fakePool = new FakePgPool();
  const repos = createGm25PgRepositories(fakePool, { tenantId: TENANT_A });

  assert.deepEqual(
    await repos.publicIntake.listDemoRequestsByTenant({ tenantId: TENANT_A }),
    []
  );
  assert.equal(
    await repos.publicIntake.getDemoRequestByReference({
      tenantId: TENANT_A,
      referenceId: 'demo_missing_999',
    }),
    null
  );
  assert.equal(
    await repos.publicIntake.getSupportTicketByReference({
      tenantId: TENANT_A,
      referenceId: 'sup_missing_999',
    }),
    null
  );
  assert.equal(
    await repos.webhookSettlement.getSettlementById({
      tenantId: TENANT_A,
      settlementId: 'stl_missing_999',
    }),
    null
  );
  assert.deepEqual(
    await repos.eventLedger.getBookingLedgerChain({
      tenantId: TENANT_A,
      bookingId: 'bk_missing_999',
    }),
    []
  );

  const verifyEmpty = await repos.eventLedger.verifyBookingLedger({
    tenantId: TENANT_A,
    bookingId: 'bk_missing_999',
  });
  assert.equal(verifyEmpty.ok, false);
  if (!verifyEmpty.ok) {
    assert.equal(verifyEmpty.code, 'EMPTY_LEDGER');
  }
});

test('19. Tampered stored PG settlement/ledger rows with non-zero worker_fee_paise fail closed on read', async () => {
  const fakePool = new FakePgPool();
  const repos = createGm25PgRepositories(fakePool, { tenantId: TENANT_A });

  fakePool.store.settlements.push({
    tenant_id: TENANT_A,
    settlement_id: 'stl_corrupt_01',
    payee_id: 'wrk_01',
    disbursement_rail: 'BANK_DBT_IMPS',
    amount_paise: '100000',
    worker_fee_paise: '50',
    utr_reference: 'UTR_CORRUPT_01',
    state: 'CONFIRMED_SETTLED',
    version: 1,
    updated_at_ms: NOW_MS,
  });

  await assert.rejects(
    () =>
      repos.webhookSettlement.getSettlementById({
        tenantId: TENANT_A,
        settlementId: 'stl_corrupt_01',
      }),
    (err) =>
      err instanceof Gm25PgRepositoryError &&
      err.status === 422 &&
      err.code === 'NON_ZERO_WORKER_FEE_FORBIDDEN'
  );
});

test('20. End-to-end compatibility: PG repositories plug directly into W135 public intake & webhook routes', async () => {
  const fakePool = new FakePgPool();
  const repos = createGm25PgRepositories(fakePool, {
    tenantId: TENANT_A,
    nowMs: () => NOW_MS,
    generateId: (p) => `${p}_e2e_01`,
  });

  function makeMockRes() {
    let statusCode = 0;
    let raw = '';
    const mockRes = {
      headersSent: false,
      writeHead(status: number) {
        statusCode = status;
        mockRes.headersSent = true;
      },
      end(chunk?: string | Buffer) {
        raw = typeof chunk === 'string' ? chunk : chunk ? chunk.toString('utf8') : '';
      },
    };
    return {
      res: mockRes as unknown as ServerResponse,
      read: () => ({ statusCode, json: raw ? JSON.parse(raw) : null }),
    };
  }

  const publicRouter = createGm25PublicIntakeRoutes({
    repository: repos.publicIntake,
    bucketSalt: TEST_RL_SALT,
    nowMs: () => NOW_MS,
  });
  const demoReq = {
    method: 'POST',
    url: GM25_PUBLIC_DEMO_ROUTE,
    headers: { 'x-csrf-token': VALID_CSRF, cookie: `atithi_csrf=${VALID_CSRF}` },
    socket: { remoteAddress: '203.0.113.88' },
    body: {
      venueName: 'Grand Bay Convention Resort',
      city: 'VISAKHAPATNAM',
      contactEmail: 'Director@GrandBay.in',
      shiftFocus: 'Conference banquet stewards',
    },
  } as unknown as IncomingMessage & { body?: unknown };
  const demoRes = makeMockRes();
  await publicRouter.handleRequest(demoReq, demoRes.res);
  assert.equal(demoRes.read().statusCode, 201);
  assert.equal(demoRes.read().json.referenceId, 'demo_e2e_01');
  assert.equal(fakePool.store.demoRequests.length, 1);

  const webhookRouter = createGm25WebhookRoutes({
    env: { RAZORPAYX_WEBHOOK_SECRET: TEST_WH_SECRET },
    repository: repos.webhookSettlement,
    requireRepository: true,
    nowMs: () => NOW_MS,
  });
  const whBody = JSON.stringify({
    provider: 'RAZORPAYX',
    eventId: 'evt_e2e_01',
    eventType: 'PROVIDER_SETTLED',
    settlementId: 'stl_e2e_01',
    payeeId: 'wrk_e2e_01',
    utr_reference: 'UTR_E2E_20261230_01',
    idempotency_key: 'gm25_e2e_idem_000000000001',
    disbursementRail: 'BANK_DBT_IMPS',
    amountPaise: '450000',
    workerFeePaise: '0',
    eventTimestampMs: NOW_MS - 500,
  });
  const sig = signWebhookPayloadHmacSha256(whBody, TEST_WH_SECRET);
  const whReq = {
    method: 'POST',
    url: GM25_RAZORPAYX_WEBHOOK_ROUTE,
    headers: { 'x-razorpayx-signature': sig },
    rawBody: whBody,
  } as unknown as IncomingMessage & { rawBody?: string };
  const whRes = makeMockRes();
  await webhookRouter.handleRequest(whReq, whRes.res);
  assert.equal(whRes.read().statusCode, 200);
  assert.equal(whRes.read().json.persisted, true);
  assert.equal(whRes.read().json.state, 'CONFIRMED_SETTLED');
  assert.equal(fakePool.store.settlements.length, 1);
  assert.equal(fakePool.store.settlementWebhooks.length, 1);
});

test('21. Serialization failure (PG SQLSTATE 40001) on ledger append maps to 409 CONFLICT', async () => {
  const fakePool = new FakePgPool();
  const ledgerRepo = new Gm25EventLedgerRepository(fakePool);

  fakePool.nextErrorOnTable = {
    matchSqlSubstring: 'INSERT INTO public.gm25_event_ledger',
    error: new FakePgError('40001', 'could not serialize access due to concurrent update'),
  };

  await assert.rejects(
    () =>
      ledgerRepo.appendEntry({
        tenantId: TENANT_A,
        input: makeLedgerInput({ eventId: 'evt_ser_01', bookingId: 'bk_ser_01' }),
      }),
    (err) => err instanceof Gm25PgRepositoryError && err.status === 409 && err.code === 'CONFLICT'
  );
  assert.equal(fakePool.txEvents.includes('ROLLBACK'), true);
});

test('[TEST-P1-02-C] canonical UTR uniqueness is tenant scoped at the repository boundary', async () => {
  const pool = new FakePgPool();
  const a = new Gm25WebhookSettlementRepository(pool, { tenantId: TENANT_A, setTenantRlsContext: true });
  const b = new Gm25WebhookSettlementRepository(pool, { tenantId: TENANT_B, setTenantRlsContext: true });
  const input = {
    envelope: makeNormalizedEnvelope({ eventType: 'PROVIDER_SETTLED', utr_reference: '  utr_tenant_scope_01  ' }),
    nextState: 'CONFIRMED_SETTLED' as const,
    receivedAtMs: NOW_MS,
  };
  assert.equal((await a.recordSettlementWebhook(input)).disposition, 'ACCEPTED_NEW');
  assert.equal((await b.recordSettlementWebhook(input)).disposition, 'ACCEPTED_NEW');
  const variant = {
    ...input,
    envelope: makeNormalizedEnvelope({
      eventType: 'PROVIDER_SETTLED', utr_reference: 'UTR_TENANT_SCOPE_01',
      idempotency_key: 'gm25_pg_idem_scope_variant_0002', settlementId: 'stl_scope_02',
    }),
  };
  await assert.rejects(() => a.recordSettlementWebhook(variant),
    (err) => err instanceof Gm25PgRepositoryError && err.status === 409 && err.code === 'DUPLICATE_UTR');
  assert.deepEqual(pool.store.settlementWebhooks.map((r) => [r.tenant_id, r.utr_reference]),
    [[TENANT_A, 'UTR_TENANT_SCOPE_01'], [TENANT_B, 'UTR_TENANT_SCOPE_01']]);
  assert.ok(pool.txEvents.includes('RLS:' + TENANT_A));
  assert.ok(pool.txEvents.includes('RLS:' + TENANT_B));
});

test('[TEST-P1-02-B contract] canonical unique-index SQLSTATE 23505 maps to DUPLICATE_UTR after rollback', async () => {
  const pool = new FakePgPool();
  const repo = new Gm25WebhookSettlementRepository(pool, { tenantId: TENANT_A });
  pool.nextErrorOnTable = {
    matchSqlSubstring: 'INSERT INTO public.gm25_settlements',
    error: Object.assign(new FakePgError('23505', 'synthetic unique violation'),
      { constraint: 'uq_gm25_settlements_tenant_utr_norm' }),
  };
  await assert.rejects(() => repo.recordSettlementWebhook({
    envelope: makeNormalizedEnvelope({ eventType: 'PROVIDER_SETTLED' }),
    nextState: 'CONFIRMED_SETTLED',
    receivedAtMs: NOW_MS,
  }), (err) => err instanceof Gm25PgRepositoryError && err.status === 409 && err.code === 'DUPLICATE_UTR');
  assert.deepEqual(pool.txEvents.slice(-2), ['ROLLBACK', 'RELEASE']);
  assert.equal(pool.store.settlementWebhooks.length, 0);
});

// Executed by the existing V4 aggregate PG16 gate when DATABASE_URL is supplied.
// Rolled back in full; no provider calls or persistent synthetic receipts.
if (process.env.DATABASE_URL) {
  test('[TEST-P1-02-B PG16] app_runtime canonical UTR indexes reject direct SQL bypasses', async () => {
    const { Pool } = await import('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const client = await pool.connect();
    const tenantA = crypto.randomUUID();
    const tenantB = crypto.randomUUID();
    const suffix = crypto.randomBytes(8).toString('hex');
    const utr = 'UTR_P1_' + suffix.toUpperCase();
    const insertSettlement = (tenant: string, id: string, value: string) => client.query(
      `INSERT INTO public.gm25_settlements
       (tenant_id, settlement_id, payee_id, disbursement_rail, amount_paise, worker_fee_paise,
        utr_reference, state, version, updated_at_ms)
       VALUES ($1,$2,'worker_p1_fixture','BANK_DBT_NEFT',100,0,$3,'CONFIRMED_SETTLED',1,0)`,
      [tenant, id, value],
    );
    const insertReceipt = (tenant: string, id: string, settlement: string, value: string) => client.query(
      `INSERT INTO public.gm25_settlement_webhooks
       (ledger_event_id,tenant_id,provider,event_id,event_type,settlement_id,payee_id,utr_reference,
        idempotency_key,disbursement_rail,amount_paise,worker_fee_paise,payload_hash,state,last_event_id,
        event_timestamp_ms,updated_at_ms)
       VALUES ($1,$2,'RAZORPAYX',$1,'PROVIDER_SETTLED',$3,'worker_p1_fixture',$4,$1,
        'BANK_DBT_NEFT',100,0,$5,'CONFIRMED_SETTLED',$1,0,0)`,
      [id, tenant, settlement, value, crypto.createHash('sha256').update(id).digest('hex')],
    );
    const assertUnique = async (write: () => Promise<unknown>, constraint: string) => {
      await client.query('SAVEPOINT p1_duplicate');
      try {
        await assert.rejects(write, (err: unknown) => {
          const pg = err as { code?: string; constraint?: string };
          return pg.code === '23505' && pg.constraint === constraint;
        });
      } finally {
        await client.query('ROLLBACK TO SAVEPOINT p1_duplicate');
        await client.query('RELEASE SAVEPOINT p1_duplicate');
      }
    };
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE app_runtime');
      assert.equal((await client.query('SELECT current_user AS role')).rows[0].role, 'app_runtime');
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantA]);
      await insertSettlement(tenantA, 'stl_a', utr.toLowerCase());
      await insertReceipt(tenantA, 'wh_a', 'stl_a', utr.toLowerCase());
      await assertUnique(() => insertSettlement(tenantA, 'stl_b', ' ' + utr + ' '),
        'uq_gm25_settlements_tenant_utr_norm');
      await assertUnique(() => insertReceipt(tenantA, 'wh_b', 'stl_a', ' ' + utr + ' '),
        'uq_gm25_wh_tenant_utr_norm');
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantB]);
      await insertSettlement(tenantB, 'stl_a', utr);
      await insertReceipt(tenantB, 'wh_a', 'stl_a', utr);
      assert.equal((await client.query('SELECT tenant_id FROM public.gm25_settlement_webhooks WHERE tenant_id = $1', [tenantA])).rowCount, 0);
      assert.equal((await client.query('SELECT tenant_id FROM public.gm25_settlement_webhooks WHERE tenant_id = $1', [tenantB])).rowCount, 1);
    } finally {
      try { await client.query('ROLLBACK'); } finally { client.release(); await pool.end(); }
    }
  });
}

test('Historical lowercase immutable receipt replays only its original financial fingerprint', async () => {
  const pool = new FakePgPool();
  const repo = new Gm25WebhookSettlementRepository(pool, { tenantId: TENANT_A });
  const input = {
    envelope: makeNormalizedEnvelope({ eventType: 'PROVIDER_SETTLED' }),
    nextState: 'CONFIRMED_SETTLED' as const,
    receivedAtMs: NOW_MS,
  };
  await repo.recordSettlementWebhook(input);
  const receipt = pool.store.settlementWebhooks[0];
  const legacyUtr = input.envelope.utr_reference.toLowerCase();
  receipt.utr_reference = legacyUtr;
  receipt.payload_hash = computeWebhookPayloadHash(input.envelope, legacyUtr);
  assert.equal((await repo.recordSettlementWebhook(input)).disposition, 'IDEMPOTENT_REPLAY');
  await assert.rejects(() => repo.recordSettlementWebhook({
    ...input,
    envelope: makeNormalizedEnvelope({ eventType: 'PROVIDER_SETTLED', amountPaise: '250001' }),
  }), (err) => err instanceof Gm25PgRepositoryError && err.code === 'PAYLOAD_FINGERPRINT_MISMATCH');
  assert.equal(pool.store.settlementWebhooks.length, 1);
  assert.equal(receipt.utr_reference, legacyUtr);
});
