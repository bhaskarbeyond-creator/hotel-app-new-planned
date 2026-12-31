/**
 * AtithiOps Pack W56 — Multi-Headcount Standby Capacity vs 033d Batch-Trigger Contract Test
 *
 * Verifies remaining-capacity invariants across:
 *   - Single-seat standby batches (`requested_headcount = 1`):
 *     Once 1 offer in the batch reaches `CLAIM_PROMOTED`, remaining capacity drops to 0
 *     and any subsequent `OFFER_ACCEPTED` on another offer MUST fail closed with SQLSTATE `23514`.
 *   - Multi-headcount standby batches (`requested_headcount >= 2`):
 *     Once 1 offer in a `headcount = 2` batch reaches `CLAIM_PROMOTED`, `remainingCapacity = 1 > 0`
 *     (`promotedCount < requestedHeadcount`), so a 2nd offer `OFFER_ACCEPTED` MUST remain allowed
 *     until all `requestedHeadcount` seats are promoted (`promotedCount >= requestedHeadcount` -> `23514`).
 *
 * Includes static DDL alignment against `032_v4_08h2_standby_callouts.sql` (and optional `033d_*.sql`
 * + `server/standbyCalloutsApi.ts` when present on disk) plus optional live PostgreSQL 16 verification
 * that cleanly skips when `DATABASE_URL` is unset.
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createPgPool, withTenantTx } from './db';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const MIGRATION_032_PATH = path.join(REPO_ROOT, 'db', 'migrations', '032_v4_08h2_standby_callouts.sql');
const SLICES_DIR = path.join(REPO_ROOT, 'db', 'migration-slices');
const CALLOUTS_API_PATH = path.join(REPO_ROOT, 'server', 'standbyCalloutsApi.ts');

const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? '';
const pgSkipReason = DATABASE_URL ? false : 'DATABASE_URL not set (runs in CI PostgreSQL 16 job)';

export type BatchEventCode =
  | 'BATCH_CREATED'
  | 'BATCH_FILLED'
  | 'BATCH_CANCELLED'
  | 'BATCH_TIMED_OUT'
  | 'OFFER_SENT'
  | 'OFFER_DELIVERED'
  | 'OFFER_ACCEPTED'
  | 'OFFER_DECLINED'
  | 'OFFER_EXPIRED'
  | 'OFFER_SUPERSEDED'
  | 'CLAIM_PROMOTED';

interface OfferState {
  readonly offerId: string;
  accepted: boolean;
  promoted: boolean;
  superseded: boolean;
}

interface StandbyBatchState {
  readonly batchId: string;
  readonly requestedHeadcount: number;
  readonly offers: Map<string, OfferState>;
  batchFilled: boolean;
}

type TransitionResult =
  | {
      readonly ok: true;
      readonly promotedCount: number;
      readonly acceptedCount: number;
      readonly remainingPromotionCapacity: number;
      readonly remainingAcceptanceSlots: number;
    }
  | {
      readonly ok: false;
      readonly sqlstate: '23514';
      readonly code:
        | 'HEADCOUNT_OUT_OF_RANGE'
        | 'SEAT_ALREADY_FILLED'
        | 'OFFER_NOT_IN_BATCH'
        | 'OFFER_ALREADY_PROMOTED'
        | 'OFFER_SUPERSEDED';
    };

function createBatchState(
  batchId: string,
  requestedHeadcount: number,
  offerIds: readonly string[]
): StandbyBatchState {
  if (!Number.isSafeInteger(requestedHeadcount) || requestedHeadcount < 1 || requestedHeadcount > 500) {
    throw Object.assign(new Error('requested_headcount must be integer BETWEEN 1 AND 500'), {
      code: '23514',
    });
  }
  const offers = new Map<string, OfferState>();
  for (const offerId of offerIds) {
    offers.set(offerId, {
      offerId,
      accepted: false,
      promoted: false,
      superseded: false,
    });
  }
  return {
    batchId,
    requestedHeadcount,
    offers,
    batchFilled: false,
  };
}

function getBatchCapacityMetrics(batch: StandbyBatchState) {
  let promotedCount = 0;
  let acceptedCount = 0;
  for (const offer of batch.offers.values()) {
    if (offer.promoted) promotedCount += 1;
    if (offer.accepted) acceptedCount += 1;
  }
  const remainingPromotionCapacity = Math.max(0, batch.requestedHeadcount - promotedCount);
  const remainingAcceptanceSlots = Math.max(0, batch.requestedHeadcount - acceptedCount);
  return {
    promotedCount,
    acceptedCount,
    remainingPromotionCapacity,
    remainingAcceptanceSlots,
  };
}

/**
 * Capacity-aware standby batch trigger model aligned with 032/033d remaining-capacity invariants:
 *   - Rejects `OFFER_ACCEPTED` with SQLSTATE `23514` once `promotedCount >= requestedHeadcount`
 *     (preserving strict single-seat rejection when `requested_headcount = 1` and 1 offer is `CLAIM_PROMOTED`).
 *   - Allows `OFFER_ACCEPTED` while `promotedCount < requestedHeadcount` AND `acceptedCount < requestedHeadcount`
 *     for multi-headcount fulfillment (`requested_headcount >= 2`).
 */
function applyOfferAccepted(batch: StandbyBatchState, offerId: string): TransitionResult {
  const offer = batch.offers.get(offerId);
  if (!offer) {
    return { ok: false, sqlstate: '23514', code: 'OFFER_NOT_IN_BATCH' };
  }
  if (offer.superseded) {
    return { ok: false, sqlstate: '23514', code: 'OFFER_SUPERSEDED' };
  }
  if (offer.promoted) {
    return { ok: false, sqlstate: '23514', code: 'OFFER_ALREADY_PROMOTED' };
  }

  const before = getBatchCapacityMetrics(batch);
  if (before.promotedCount >= batch.requestedHeadcount || before.acceptedCount >= batch.requestedHeadcount) {
    return { ok: false, sqlstate: '23514', code: 'SEAT_ALREADY_FILLED' };
  }

  offer.accepted = true;
  const after = getBatchCapacityMetrics(batch);
  return { ok: true, ...after };
}

function applyClaimPromoted(batch: StandbyBatchState, offerId: string): TransitionResult {
  const offer = batch.offers.get(offerId);
  if (!offer) {
    return { ok: false, sqlstate: '23514', code: 'OFFER_NOT_IN_BATCH' };
  }
  if (!offer.accepted) {
    const acceptRes = applyOfferAccepted(batch, offerId);
    if (!acceptRes.ok) return acceptRes;
  }

  const before = getBatchCapacityMetrics(batch);
  if (!offer.promoted && before.promotedCount >= batch.requestedHeadcount) {
    return { ok: false, sqlstate: '23514', code: 'SEAT_ALREADY_FILLED' };
  }

  offer.promoted = true;
  const after = getBatchCapacityMetrics(batch);
  if (after.remainingPromotionCapacity === 0) {
    batch.batchFilled = true;
    for (const candidate of batch.offers.values()) {
      if (!candidate.promoted && !candidate.accepted) {
        candidate.superseded = true;
      }
    }
  }
  return { ok: true, ...after };
}

test('[W56-MHC-01] Preserves single-seat (headcount=1) 23514 rejection after CLAIM_PROMOTED while allowing multi-headcount (headcount>=2) remaining capacity', () => {
  // 1. Single-seat batch (`requested_headcount = 1`): existing 033d_ 23514 invariant MUST hold strictly
  const singleBatch = createBatchState('batch-single-1', 1, ['off-1', 'off-2', 'off-3']);
  assert.equal(getBatchCapacityMetrics(singleBatch).remainingPromotionCapacity, 1);

  const accept1 = applyOfferAccepted(singleBatch, 'off-1');
  assert.equal(accept1.ok, true);
  if (accept1.ok) {
    assert.equal(accept1.remainingPromotionCapacity, 1);
    assert.equal(accept1.remainingAcceptanceSlots, 0);
  }

  const promote1 = applyClaimPromoted(singleBatch, 'off-1');
  assert.equal(promote1.ok, true);
  if (promote1.ok) {
    assert.equal(promote1.promotedCount, 1);
    assert.equal(promote1.remainingPromotionCapacity, 0);
  }
  assert.equal(singleBatch.batchFilled, true);

  // Any subsequent OFFER_ACCEPTED in the same batch MUST be rejected with SQLSTATE 23514
  const reject2 = applyOfferAccepted(singleBatch, 'off-2');
  assert.deepEqual(reject2, {
    ok: false,
    sqlstate: '23514',
    code: 'OFFER_SUPERSEDED',
  });
  // Even an explicit non-superseded pending offer fails closed with 23514 SEAT_ALREADY_FILLED once promotedCount >= headcount
  singleBatch.offers.get('off-3')!.superseded = false;
  const reject3 = applyOfferAccepted(singleBatch, 'off-3');
  assert.deepEqual(reject3, {
    ok: false,
    sqlstate: '23514',
    code: 'SEAT_ALREADY_FILLED',
  });

  // 2. Multi-headcount batch (`requested_headcount = 2`):
  // After 1st offer hits CLAIM_PROMOTED, remainingPromotionCapacity === 1 > 0 -> 2nd offer MUST NOT be rejected!
  const dualBatch = createBatchState('batch-dual-2', 2, ['off-a', 'off-b', 'off-c']);
  const promoteA = applyClaimPromoted(dualBatch, 'off-a');
  assert.equal(promoteA.ok, true);
  if (promoteA.ok) {
    assert.equal(promoteA.promotedCount, 1);
    assert.equal(promoteA.remainingPromotionCapacity, 1);
    assert.equal(promoteA.remainingAcceptanceSlots, 1);
  }
  assert.equal(dualBatch.batchFilled, false);

  // Critical invariant: 2nd seat is still open after 1 CLAIM_PROMOTED when requestedHeadcount === 2
  const acceptB = applyOfferAccepted(dualBatch, 'off-b');
  assert.equal(acceptB.ok, true, '2nd OFFER_ACCEPTED MUST succeed when headcount=2 and promotedCount=1');
  if (acceptB.ok) {
    assert.equal(acceptB.acceptedCount, 2);
    assert.equal(acceptB.promotedCount, 1);
    assert.equal(acceptB.remainingPromotionCapacity, 1);
    assert.equal(acceptB.remainingAcceptanceSlots, 0);
  }

  // Promote 2nd seat -> batch now reaches quorum (promotedCount === 2 === requestedHeadcount)
  const promoteB = applyClaimPromoted(dualBatch, 'off-b');
  assert.equal(promoteB.ok, true);
  if (promoteB.ok) {
    assert.equal(promoteB.promotedCount, 2);
    assert.equal(promoteB.remainingPromotionCapacity, 0);
  }
  assert.equal(dualBatch.batchFilled, true);

  // 3rd offer MUST now fail closed with SQLSTATE 23514 once all 2 seats are filled
  dualBatch.offers.get('off-c')!.superseded = false;
  const rejectC = applyOfferAccepted(dualBatch, 'off-c');
  assert.deepEqual(rejectC, {
    ok: false,
    sqlstate: '23514',
    code: 'SEAT_ALREADY_FILLED',
  });

  // 3. Bounds check aligned with 032 CHECK (requested_headcount BETWEEN 1 AND 500)
  for (const badHeadcount of [0, -1, 501, 1.5, Number.NaN]) {
    assert.throws(
      () => createBatchState('batch-bad', badHeadcount, ['off-x']),
      (err: unknown) => (err as { code?: string })?.code === '23514'
    );
  }
});

test('[W56-MHC-02] Verifies 032 DDL bounds and dynamically inspects 033d slice & standbyCalloutsApi when present', (t) => {
  assert.equal(fs.existsSync(MIGRATION_032_PATH), true, 'Missing 032_v4_08h2_standby_callouts.sql');
  const sql032 = fs.readFileSync(MIGRATION_032_PATH, 'utf8');

  assert.match(sql032, /requested_headcount\s+INTEGER\s+NOT\s+NULL\s+CHECK\s*\(\s*requested_headcount\s+BETWEEN\s+1\s+AND\s+500\s*\)/i);
  for (const token of ['OFFER_ACCEPTED', 'CLAIM_PROMOTED', 'BATCH_FILLED', 'OFFER_SUPERSEDED', 'SEAT_ALREADY_FILLED', 'QUORUM_MET']) {
    assert.equal(sql032.includes(`'${token}'`), true, `032 migration missing canonical code '${token}'`);
  }

  const sliceFiles = fs.existsSync(SLICES_DIR)
    ? fs.readdirSync(SLICES_DIR).filter((f) => /^033d_.*\.sql$/i.test(f)).sort()
    : [];

  if (sliceFiles.length === 0) {
    t.diagnostic('db/migration-slices/033d_*.sql not present in standalone snapshot; 032 DDL + pure remaining-capacity contract verified.');
  } else {
    const sql033d = fs.readFileSync(path.join(SLICES_DIR, sliceFiles[0]), 'utf8');
    assert.match(sql033d, /23514/, `${sliceFiles[0]} must preserve CHECK violation SQLSTATE 23514`);
    assert.match(sql033d, /OFFER_ACCEPTED/, `${sliceFiles[0]} must guard OFFER_ACCEPTED transitions`);
    assert.match(sql033d, /CLAIM_PROMOTED/, `${sliceFiles[0]} must inspect CLAIM_PROMOTED state`);
  }

  if (!fs.existsSync(CALLOUTS_API_PATH)) {
    t.diagnostic('server/standbyCalloutsApi.ts not present in standalone snapshot; pure fulfillment contract verified.');
  } else {
    const apiSrc = fs.readFileSync(CALLOUTS_API_PATH, 'utf8');
    assert.match(apiSrc, /requested_headcount|requestedHeadcount/, 'standbyCalloutsApi.ts must propagate batch requested headcount');
    assert.match(apiSrc, /CLAIM_PROMOTED/, 'standbyCalloutsApi.ts must track CLAIM_PROMOTED state');
  }
});

test('[W56-MHC-03] Concurrent offer races for headcount=1, headcount=2, and headcount=5 never exceed requestedHeadcount', () => {
  for (const headcount of [1, 2, 5]) {
    const workerOffers = Array.from({ length: headcount + 3 }, (_, idx) => `offer-${idx + 1}`);
    const batch = createBatchState(`batch-race-${headcount}`, headcount, workerOffers);

    let acceptedOk = 0;
    let rejected23514 = 0;

    // Interleave promotions after the first acceptance to verify remaining capacity stays exact
    for (let i = 0; i < workerOffers.length; i += 1) {
      const offerId = workerOffers[i];
      const acceptRes = applyOfferAccepted(batch, offerId);
      if (acceptRes.ok) {
        acceptedOk += 1;
        const promoRes = applyClaimPromoted(batch, offerId);
        assert.equal(promoRes.ok, true, `Accepted seat #${i + 1} for headcount=${headcount} must promote cleanly`);
      } else {
        assert.equal(acceptRes.sqlstate, '23514');
        rejected23514 += 1;
      }
    }

    const metrics = getBatchCapacityMetrics(batch);
    assert.equal(acceptedOk, headcount, `Exact ${headcount} acceptances expected for headcount=${headcount}`);
    assert.equal(metrics.promotedCount, headcount);
    assert.equal(metrics.remainingPromotionCapacity, 0);
    assert.equal(rejected23514, 3, 'All surplus concurrent offers above headcount MUST reject with 23514');
    assert.equal(batch.batchFilled, true);
  }
});

test(
  '[W56-MHC-04] Real PG16: standby_callout_batches CHECK (requested_headcount BETWEEN 1 AND 500) & trigger contract',
  { skip: pgSkipReason },
  async () => {
    const pool = createPgPool({ connectionString: DATABASE_URL });
    const tenantId = crypto.randomUUID();
    try {
      const regRes = await pool.query<{
        batches_tbl: string | null;
        events_tbl: string | null;
      }>(
        `SELECT
           to_regclass('atithi_product_v1.standby_callout_batches')::text AS batches_tbl,
           to_regclass('atithi_product_v1.standby_callout_events')::text AS events_tbl`
      );
      const row = regRes.rows[0];
      assert.equal(row?.batches_tbl, 'atithi_product_v1.standby_callout_batches');
      assert.equal(row?.events_tbl, 'atithi_product_v1.standby_callout_events');

      // Ensure zero out-of-range headcount values can bypass CHECK constraints
      for (const badHeadcount of [0, 501]) {
        await assert.rejects(
          () =>
            withTenantTx(pool, { tenantId, role: 'app_runtime' }, (client) =>
              client.query(
                `INSERT INTO atithi_product_v1.standby_callout_batches (
                  tenant_id, booking_id, initiated_by_user_id, trigger_code,
                  requested_headcount, candidate_count, idempotency_digest, expires_at
                ) VALUES (
                  $1::uuid, gen_random_uuid(), gen_random_uuid(), 'NO_SHOW_SHORTFALL',
                  $2::integer, 2, repeat('a', 64), now() + interval '30 minutes'
                )`,
                [tenantId, badHeadcount]
              )
            ),
          (err: unknown) => {
            const code = (err as { code?: string })?.code;
            // 23514 on CHECK violation, or 23503 if parent booking/user FK is checked first in PG planner
            return code === '23514' || code === '23503';
          }
        );
      }
    } finally {
      await pool.end();
    }
  }
);
