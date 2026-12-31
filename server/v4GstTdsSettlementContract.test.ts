import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_GST_RATE_BPS,
  PaymentCallbackReplayGuard,
  SettlementContractError,
  WORKER_FEE_PAISE_INVARIANT,
  calculateGstTdsSettlement,
  computeBigIntBpsHalfUp,
  deserializeSettlementFromWireJson,
  parseWireDecimalBigInt,
  serializeSettlementToWireJson,
  type PaymentCallbackEventInput,
} from '../src/domain/v4GstTdsSettlementContract.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTRACT_PATH = path.resolve(__dirname, '../src/domain/v4GstTdsSettlementContract.ts');

test('PACK-W123: static hygiene enforces zero float arithmetic, zero CSS, zero wallet bypasses, and zero sinks', () => {
  const src = fs.readFileSync(CONTRACT_PATH, 'utf8');
  assert.equal(/\bMath\.(?:round|floor|ceil|random)\s*\(/.test(src), false);
  assert.equal(/\.css['"]/.test(src), false);
  assert.equal(/\bdark:/.test(src), false);
  assert.equal(src.includes(`${'dangerously'}${'SetInnerHTML'}`), false);
  assert.equal(src.includes(`${'pending'}${'Blueprints'}`), false);
  assert.equal(DEFAULT_GST_RATE_BPS, 1800n);
  assert.equal(WORKER_FEE_PAISE_INVARIANT, 0n);
});

test('PACK-W123: intra-state CGST+SGST vs inter-state IGST with BigInt half-up rounding and odd-paisa SGST split', () => {
  // Taxable = 10005n, 18% GST -> (10005*1800 + 5000)/10000 = 1801n (odd) => CGST 900n + SGST 901n
  // TDS 194C_OTHER (2% of taxable 10005n) -> (10005*200 + 5000)/10000 = 200n
  const intra = calculateGstTdsSettlement({
    settlementId: 'stl_intra_001',
    invoiceId: 'inv_hyd_001',
    payeeId: 'agency_hyd_01',
    payeeType: 'AGENCY_CONTRACTOR',
    disbursementRail: 'BANK_DBT_NEFT',
    buyerStateCode: '36', // Telangana
    supplierStateCode: '36', // Telangana -> INTRA_STATE
    taxableAmountPaise: 10_005n,
    workerPassThroughWagePaise: 8_000n,
    workerFeePaise: 0n,
    tdsSection: '194C_OTHER',
  });

  assert.equal(intra.supplyType, 'INTRA_STATE');
  assert.equal(intra.totalGstPaise, 1_801n);
  assert.equal(intra.cgstPaise, 900n);
  assert.equal(intra.sgstPaise, 901n);
  assert.equal(intra.igstPaise, 0n);
  assert.equal(intra.cgstPaise + intra.sgstPaise, intra.totalGstPaise);
  assert.equal(intra.invoiceGrossTotalPaise, 11_806n);
  assert.equal(intra.tdsDeductedPaise, 200n); // TDS computed on taxable base, excluding GST
  assert.equal(intra.netSettlementPayablePaise, 11_606n);
  assert.equal(intra.workerFeePaise, 0n);
  assert.equal(intra.walletUsed, false);
  assert.equal(intra.settlementMode, 'DIRECT_BANK_DBT_ONLY');

  // Half-up rounding boundary check: (25 * 200 + 5000) / 10000 = 10000 / 10000 = 1n (exact 0.50 paisa -> 1n)
  assert.equal(computeBigIntBpsHalfUp(25n, 200n), 1n);
  // 24 * 200 + 5000 = 9800 / 10000 = 0n (0.48 paisa -> 0n)
  assert.equal(computeBigIntBpsHalfUp(24n, 200n), 0n);

  // Inter-state (Karnataka 29 -> Telangana 36) -> 100% IGST, 0 CGST/SGST
  const inter = calculateGstTdsSettlement({
    settlementId: 'stl_inter_002',
    invoiceId: 'inv_blr_002',
    payeeId: 'agency_blr_01',
    payeeType: 'AGENCY_CONTRACTOR',
    disbursementRail: 'BANK_DBT_IMPS',
    buyerStateCode: '36',
    supplierStateCode: '29',
    taxableAmountPaise: 500_000n,
    workerFeePaise: 0n,
    tdsSection: '194J_PROF', // 10%
  });

  assert.equal(inter.supplyType, 'INTER_STATE');
  assert.equal(inter.cgstPaise, 0n);
  assert.equal(inter.sgstPaise, 0n);
  assert.equal(inter.igstPaise, 90_000n);
  assert.equal(inter.totalGstPaise, 90_000n);
  assert.equal(inter.invoiceGrossTotalPaise, 590_000n);
  assert.equal(inter.tdsDeductedPaise, 50_000n);
  assert.equal(inter.netSettlementPayablePaise, 540_000n);
});

test('PACK-W123: worker direct DBT payout enforces ₹0 fee, 0 TDS, 0 GST, and NO worker wallet', () => {
  const workerDbt = calculateGstTdsSettlement({
    settlementId: 'stl_worker_001',
    invoiceId: 'inv_worker_001',
    payeeId: 'wrk_901',
    payeeType: 'WORKER_DIRECT_DBT',
    disbursementRail: 'BANK_DBT_UPI_BANK',
    buyerStateCode: '27',
    supplierStateCode: '27',
    taxableAmountPaise: 120_000n,
    workerPassThroughWagePaise: 120_000n,
    workerFeePaise: 0n,
    tdsSection: 'NONE',
  });

  assert.equal(workerDbt.workerFeePaise, 0n);
  assert.equal(workerDbt.tdsDeductedPaise, 0n);
  assert.equal(workerDbt.totalGstPaise, 0n);
  assert.equal(workerDbt.netSettlementPayablePaise, 120_000n);
  assert.equal(workerDbt.walletUsed, false);

  // Adversarial: charging ₹0.01 (1n) worker fee fails closed
  assert.throws(
    () =>
      calculateGstTdsSettlement({
        settlementId: 'stl_bad_fee',
        invoiceId: 'inv_01',
        payeeId: 'wrk_01',
        payeeType: 'WORKER_DIRECT_DBT',
        disbursementRail: 'BANK_DBT_IMPS',
        buyerStateCode: '27',
        supplierStateCode: '27',
        taxableAmountPaise: 100_000n,
        workerFeePaise: 1n,
        tdsSection: 'NONE',
      }),
    (err: unknown) =>
      err instanceof SettlementContractError && err.code === 'ZERO_WORKER_FEE_VIOLATION'
  );

  // Adversarial: worker wallet disbursement rail rejected
  for (const walletRail of ['WALLET', 'WORKER_WALLET', 'INTERNAL_WALLET', 'PAYTM_WALLET']) {
    assert.throws(
      () =>
        calculateGstTdsSettlement({
          settlementId: 'stl_bad_wallet',
          invoiceId: 'inv_01',
          payeeId: 'wrk_01',
          payeeType: 'WORKER_DIRECT_DBT',
          disbursementRail: walletRail,
          buyerStateCode: '27',
          supplierStateCode: '27',
          taxableAmountPaise: 100_000n,
          workerFeePaise: 0n,
          tdsSection: 'NONE',
        }),
      (err: unknown) =>
        err instanceof SettlementContractError && err.code === 'WALLET_DISBURSEMENT_FORBIDDEN'
    );
  }

  // Adversarial: attempting TDS deduction against a worker payout fails closed
  assert.throws(
    () =>
      calculateGstTdsSettlement({
        settlementId: 'stl_bad_tds_worker',
        invoiceId: 'inv_01',
        payeeId: 'wrk_01',
        payeeType: 'WORKER_DIRECT_DBT',
        disbursementRail: 'BANK_DBT_IMPS',
        buyerStateCode: '27',
        supplierStateCode: '27',
        taxableAmountPaise: 100_000n,
        workerFeePaise: 0n,
        tdsSection: '194C_INDIVIDUAL_HUF',
      }),
    (err: unknown) =>
      err instanceof SettlementContractError && err.code === 'WORKER_TDS_FORBIDDEN'
  );
});

test('PACK-W123: decimal-string wire serialization preserves exact BigInt values above Number.MAX_SAFE_INTEGER and rejects tampering', () => {
  // Huge amount well above Number.MAX_SAFE_INTEGER (9_007_199_254_740_991)
  const hugeBase = 900_719_925_474_099_999_123n;
  assert.equal(hugeBase > BigInt(Number.MAX_SAFE_INTEGER), true);

  const hugeSettlement = calculateGstTdsSettlement({
    settlementId: 'stl_enterprise_99',
    invoiceId: 'inv_enterprise_99',
    payeeId: 'agency_national_01',
    payeeType: 'AGENCY_CONTRACTOR',
    disbursementRail: 'BANK_DBT_NEFT',
    buyerStateCode: '27',
    supplierStateCode: '29',
    taxableAmountPaise: hugeBase,
    workerFeePaise: 0n,
    tdsSection: '194C_OTHER',
  });

  const wire = serializeSettlementToWireJson(hugeSettlement);
  const wireJson = JSON.stringify(wire);
  const decoded = deserializeSettlementFromWireJson(JSON.parse(wireJson));

  assert.equal(decoded.taxableAmountPaise, hugeBase);
  assert.equal(decoded.igstPaise, hugeSettlement.igstPaise);
  assert.equal(decoded.tdsDeductedPaise, hugeSettlement.tdsDeductedPaise);
  assert.equal(decoded.netSettlementPayablePaise, hugeSettlement.netSettlementPayablePaise);
  assert.equal(wire.netSettlementPayablePaise, decoded.netSettlementPayablePaise.toString(10));

  // Adversarial: tampered wire total (1 paisa off) throws SETTLEMENT_TAMPER_DETECTED
  const tamperedWire = {
    ...wire,
    netSettlementPayablePaise: (decoded.netSettlementPayablePaise - 1n).toString(10),
  };
  assert.throws(
    () => deserializeSettlementFromWireJson(tamperedWire),
    (err: unknown) =>
      err instanceof SettlementContractError && err.code === 'SETTLEMENT_TAMPER_DETECTED'
  );

  // Adversarial: malformed decimal strings (float, scientific notation, leading zero, JS number) rejected
  assert.throws(
    () => parseWireDecimalBigInt(1000 as unknown, 'taxableAmountPaise'),
    (err: unknown) =>
      err instanceof SettlementContractError && err.code === 'WIRE_NON_STRING_PAISE'
  );
  for (const badStr of ['100.50', '1e12', '0123', '-500', ' 100 ']) {
    assert.throws(
      () => parseWireDecimalBigInt(badStr, 'taxableAmountPaise'),
      (err: unknown) =>
        err instanceof SettlementContractError && err.code === 'WIRE_INVALID_DECIMAL_STRING'
    );
  }
});

test('PACK-W123: idempotent callback replay guard yields 0 duplicate payouts and rejects conflicting payloads / duplicate UTRs', () => {
  const guard = new PaymentCallbackReplayGuard();
  const baseCallback: PaymentCallbackEventInput = {
    idempotencyKey: 'cb_key_98765',
    providerEventId: 'evt_pa_001',
    utrReference: 'UTR202604120001',
    settlementId: 'stl_001',
    payeeType: 'AGENCY_CONTRACTOR',
    disbursementRail: 'BANK_DBT_NEFT',
    netPayablePaise: 540_000n,
    tdsDeductedPaise: 50_000n,
    workerFeePaise: 0n,
    status: 'SETTLED',
  };

  // 1. First execution dispatches 1 payout
  const first = guard.processCallback(baseCallback);
  assert.equal(first.outcome, 'ACCEPTED_FIRST_EXECUTION');
  assert.equal(first.shouldDispatchPayout, true);
  assert.equal(first.payoutCountDelta, 1);

  // 2. Exact duplicate replay -> ignored with 0 duplicate payouts
  const replay = guard.processCallback({ ...baseCallback });
  assert.equal(replay.outcome, 'IDEMPOTENT_REPLAY_IGNORED');
  assert.equal(replay.shouldDispatchPayout, false);
  assert.equal(replay.payoutCountDelta, 0);
  assert.equal(replay.canonicalFingerprint, first.canonicalFingerprint);
  assert.equal(guard.snapshotCount(), 1);

  // 3. Adversarial: same idempotencyKey with mutated amount -> fail-closed conflict
  assert.throws(
    () =>
      guard.processCallback({
        ...baseCallback,
        netPayablePaise: 540_001n,
      }),
    (err: unknown) =>
      err instanceof SettlementContractError && err.code === 'CALLBACK_CONFLICT_PAYLOAD_MISMATCH'
  );

  // 4. Adversarial: different idempotencyKey reusing the same UTR -> blocked
  assert.throws(
    () =>
      guard.processCallback({
        ...baseCallback,
        idempotencyKey: 'cb_key_different_999',
        providerEventId: 'evt_pa_002',
      }),
    (err: unknown) =>
      err instanceof SettlementContractError && err.code === 'DUPLICATE_UTR_REPLAY_BLOCKED'
  );

  // 5. Adversarial: different idempotencyKey & different UTR trying to double-settle same settlementId -> blocked
  assert.throws(
    () =>
      guard.processCallback({
        ...baseCallback,
        idempotencyKey: 'cb_key_different_888',
        providerEventId: 'evt_pa_003',
        utrReference: 'UTR202604129999',
      }),
    (err: unknown) =>
      err instanceof SettlementContractError &&
      err.code === 'SETTLEMENT_ALREADY_FINALIZED_WITH_DIFFERENT_UTR'
  );
});
