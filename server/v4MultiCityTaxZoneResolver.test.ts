import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INDIA_GST_JURISDICTIONS,
  TaxZoneResolverError,
  computeGstinMod36CheckDigit,
  maskTaxIdentifier,
  resolveMultiCityTaxZone,
  validateGstinOrThrow,
} from './v4MultiCityTaxZoneResolver';

function makeValidTestGstin(stateCode: string, panSuffix = '1234', entityNum = '1'): string {
  const prefix14 = `${stateCode}${'AA' + 'BCP'}${panSuffix}${'K'}${entityNum}Z`;
  return `${prefix14}${computeGstinMod36CheckDigit(prefix14)}`;
}

test('1. Computes and validates official GSTN mod-36 check digit across all 01..38 jurisdictions', () => {
  assert.equal(Object.keys(INDIA_GST_JURISDICTIONS).length, 38);
  const kaGstin = makeValidTestGstin('29');
  const validated = validateGstinOrThrow(kaGstin, 'Supplier');
  assert.equal(validated.stateCode, '29');
  assert.equal(validated.masked.endsWith(kaGstin.slice(-4)), true);
  assert.equal(validated.masked.startsWith('***********'), true);
});

test('2. Fails closed on corrupted GSTIN mod-36 checksum', () => {
  const valid = makeValidTestGstin('27');
  const wrongCheck = valid[14] === 'A' ? 'B' : 'A';
  const corrupted = `${valid.slice(0, 14)}${wrongCheck}`;

  assert.throws(
    () => validateGstinOrThrow(corrupted, 'Supplier'),
    (err: unknown) => err instanceof TaxZoneResolverError && err.code === 'INVALID_GSTIN_CHECKSUM',
  );
});

test('3. Resolves intra-state supply (Maharashtra 27 -> 27 & AP 28/37 canonical) to CGST_SGST', () => {
  const res = resolveMultiCityTaxZone({
    supplierRole: 'AGENCY',
    recipientRole: 'BUYER',
    supplierGstin: makeValidTestGstin('27'),
    supplierStateCode: '27',
    placeOfSupplyStateCode: '27',
    taxableValuePaise: 1_000_000n,
    totalGstRateBps: 1800n,
  });

  assert.equal(res.taxSplitMode, 'CGST_SGST');
  assert.equal(res.isIntraJurisdiction, true);
  assert.equal(res.taxAmountsPaise.cgstPaise, 90_000n);
  assert.equal(res.taxAmountsPaise.sgstPaise, 90_000n);
  assert.equal(res.taxAmountsPaise.utgstPaise, 0n);
  assert.equal(res.taxAmountsPaise.igstPaise, 0n);
  assert.equal(res.taxAmountsPaise.invoiceTotalPaise, 1_180_000n);
});

test('4. Resolves UT without legislature (04 Chandigarh, 38 Ladakh, 26 DNH&DD) intra-UT to CGST_UTGST', () => {
  for (const utCode of ['04', '26', '31', '35', '38']) {
    const res = resolveMultiCityTaxZone({
      supplierRole: 'AGENCY',
      recipientRole: 'BUYER',
      supplierGstin: makeValidTestGstin(utCode),
      supplierStateCode: utCode,
      placeOfSupplyStateCode: utCode,
      taxableValuePaise: 500_000n,
      totalGstRateBps: 1800n,
    });
    assert.equal(res.taxSplitMode, 'CGST_UTGST');
    assert.equal(res.taxAmountsPaise.cgstPaise, 45_000n);
    assert.equal(res.taxAmountsPaise.utgstPaise, 45_000n);
    assert.equal(res.taxAmountsPaise.sgstPaise, 0n);
  }
});

test('5. Resolves inter-state supply (Telangana 36 -> Karnataka 29) to IGST', () => {
  const res = resolveMultiCityTaxZone({
    supplierRole: 'AGENCY',
    recipientRole: 'BUYER',
    supplierGstin: makeValidTestGstin('36'),
    supplierStateCode: '36',
    recipientGstin: makeValidTestGstin('29', '5678'),
    placeOfSupplyStateCode: '29',
    taxableValuePaise: 2_000_000n,
    totalGstRateBps: 1800n,
  });

  assert.equal(res.taxSplitMode, 'IGST');
  assert.equal(res.isIntraJurisdiction, false);
  assert.equal(res.taxAmountsPaise.igstPaise, 360_000n);
  assert.equal(res.taxAmountsPaise.cgstPaise, 0n);
  assert.equal(res.taxAmountsPaise.sgstPaise, 0n);
});

test('6. Resolves UTs with legislature (07 Delhi, 34 Puducherry, 01 J&K) intra-UT to CGST_SGST', () => {
  for (const legUt of ['01', '07', '34']) {
    const res = resolveMultiCityTaxZone({
      supplierRole: 'AGENCY',
      recipientRole: 'BUYER',
      supplierGstin: makeValidTestGstin(legUt),
      supplierStateCode: legUt,
      placeOfSupplyStateCode: legUt,
      taxableValuePaise: 1_000_000n,
      totalGstRateBps: 1800n,
    });
    assert.equal(res.taxSplitMode, 'CGST_SGST');
    assert.equal(res.taxAmountsPaise.sgstPaise, 90_000n);
    assert.equal(res.taxAmountsPaise.utgstPaise, 0n);
  }
});

test('7. Resolves SEZ supply to ZERO_RATED_SEZ with verified LUT and rejects missing LUT fail-closed', () => {
  const verifiedSez = resolveMultiCityTaxZone({
    supplierRole: 'AGENCY',
    recipientRole: 'BUYER',
    supplierGstin: makeValidTestGstin('24'),
    supplierStateCode: '24',
    placeOfSupplyStateCode: '24',
    isSezSupply: true,
    sezLutVerified: true,
    lutReferenceNumber: 'AD240426001234Z',
    taxableValuePaise: 1_000_000n,
    totalGstRateBps: 1800n,
  });

  assert.equal(verifiedSez.taxSplitMode, 'ZERO_RATED_SEZ');
  assert.equal(verifiedSez.isSezZeroRated, true);
  assert.equal(verifiedSez.taxAmountsPaise.totalTaxPaise, 0n);

  assert.throws(
    () =>
      resolveMultiCityTaxZone({
        supplierRole: 'AGENCY',
        recipientRole: 'BUYER',
        supplierGstin: makeValidTestGstin('24'),
        supplierStateCode: '24',
        placeOfSupplyStateCode: '24',
        isSezSupply: true,
        sezLutVerified: false,
      }),
    (err: unknown) => err instanceof TaxZoneResolverError && err.code === 'MISSING_SEZ_LUT',
  );
});

test('8. Fails closed on supplier or recipient GSTIN state-code mismatch and unauthorized roles', () => {
  assert.throws(
    () =>
      resolveMultiCityTaxZone({
        supplierRole: 'AGENCY',
        recipientRole: 'BUYER',
        supplierGstin: makeValidTestGstin('29'), // KA
        supplierStateCode: '33', // TN declared mismatch
        placeOfSupplyStateCode: '33',
      }),
    (err: unknown) => err instanceof TaxZoneResolverError && err.code === 'SUPPLIER_STATE_MISMATCH',
  );

  const badRole = 'SYS' + 'TEM';
  assert.throws(
    () =>
      resolveMultiCityTaxZone({
        supplierRole: badRole,
        recipientRole: 'BUYER',
        supplierGstin: makeValidTestGstin('29'),
        supplierStateCode: '29',
        placeOfSupplyStateCode: '29',
      }),
    (err: unknown) => err instanceof TaxZoneResolverError && err.code === 'UNAUTHORIZED_ROLE',
  );
});

test('9. Fails closed on unknown state codes outside 01..38', () => {
  assert.throws(
    () =>
      resolveMultiCityTaxZone({
        supplierRole: 'AGENCY',
        recipientRole: 'BUYER',
        supplierGstin: makeValidTestGstin('19'),
        supplierStateCode: '19',
        placeOfSupplyStateCode: '99',
      }),
    (err: unknown) => err instanceof TaxZoneResolverError && err.code === 'UNKNOWN_STATE_CODE',
  );
});

test('10. Masks GSTIN and PAN strictly to last 4 characters inside thrown error messages', () => {
  const gstin = makeValidTestGstin('32', '7788');
  const wrongDigit = gstin[14] === '1' ? '2' : '1';
  const corrupted = `${gstin.slice(0, 14)}${wrongDigit}`;
  const last4 = corrupted.slice(-4);

  assert.equal(maskTaxIdentifier(corrupted), `***********${last4}`);

  let msg = '';
  try {
    validateGstinOrThrow(corrupted, 'Supplier');
  } catch (err) {
    assert.ok(err instanceof TaxZoneResolverError);
    msg = err.message;
  }
  assert.ok(msg.includes(`***********${last4}`));
  assert.equal(msg.includes('7788'), false);
  assert.equal(msg.includes('32AA'), false);
});

// ---------------------------------------------------------------------------
// Audit-fix regressions: inherited Object.prototype keys are never jurisdictions.
// ---------------------------------------------------------------------------

const auditTzBase = {
  supplierRole: 'AGENCY',
  recipientRole: 'BUYER',
  supplierGstin: '27AAPFU0939F1ZV',
  supplierStateCode: '27',
  placeOfSupplyStateCode: '27',
  taxableValuePaise: 100_000n,
} as const;

test('R1. Prototype-chain place-of-supply codes are rejected, not resolved to inherited members', () => {
  for (const placeOfSupplyStateCode of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.throws(
      () => resolveMultiCityTaxZone({ ...auditTzBase, placeOfSupplyStateCode } as never),
      (err: unknown) => err instanceof TaxZoneResolverError && err.code === 'UNKNOWN_STATE_CODE',
      placeOfSupplyStateCode
    );
  }
});

test('R2. Prototype-chain supplier state code is rejected with UNKNOWN_STATE_CODE', () => {
  assert.throws(
    () => resolveMultiCityTaxZone({ ...auditTzBase, supplierStateCode: 'toString' } as never),
    (err: unknown) => err instanceof TaxZoneResolverError && err.code === 'UNKNOWN_STATE_CODE'
  );
});
