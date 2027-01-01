/**
 * AtithiOps V4 — Unit Tests for `server/v4BankUpiValidationGuard.ts`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BankUpiGuardError,
  maskBankAccountNumber,
  maskUpiVpa,
  sanitizeForBankUpiLogs,
  scrubBankUpiLogText,
  validateBankAccountNumber,
  validateDirectDbtBeneficiary,
  validateDirectDbtPayoutMode,
  validateIfsc,
  validateUpiVpa,
} from './v4BankUpiValidationGuard';

test('[BANK-UPI-01] Module has zero external imports', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'server/v4BankUpiValidationGuard.ts'), 'utf8');
  const imports = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.deepEqual(imports, []);
});

test('[BANK-UPI-02] Strictly validates Indian IFSC codes (^[A-Z]{4}0[A-Z0-9]{6}$)', () => {
  for (const valid of ['HDFC0001234', 'SBIN0000456', 'ICIC0009999', 'UTIB0CCH274']) {
    const res = validateIfsc(valid);
    assert.equal(res.ok, true);
    if (res.ok) assert.equal(res.value, valid);
  }

  const invalidIfscs = [
    'hdfc0001234', // lowercase rejected
    'HDFC1001234', // 5th char must be 0
    'HDFC000123', // 10 chars
    'HDFC00012345', // 12 chars
    '12340001234', // first 4 must be alpha
    'HDFC0 01234', // space
    'HDFC000123\0', // null byte
    '',
    null,
  ];
  for (const bad of invalidIfscs) {
    const res = validateIfsc(bad);
    assert.equal(res.ok, false, `Expected invalid IFSC for ${String(bad)}`);
    if (!res.ok && typeof bad === 'string' && bad.length >= 4) {
      assert.equal(res.message.includes(bad), false);
    }
  }
});

test('[BANK-UPI-03] Strictly validates bank account numbers (9..18 ASCII digits) and rejects all-zero/trivial sequences', () => {
  for (const valid of ['50100234567890', '918273645', '100200300400500678']) {
    const res = validateBankAccountNumber(valid);
    assert.equal(res.ok, true, `Expected valid account for ${valid}`);
  }

  for (const tooShortOrBad of [
    '12345678', // 8 digits
    '1234567890123456789', // 19 digits
    '5010 0234 5678', // spaces
    '5010-0234-5678', // hyphens
    '501002345678A', // alpha
    '१२३४५६७८९', // non-ASCII Devanagari digits
    '501002345\0', // null byte
    '',
  ]) {
    const res = validateBankAccountNumber(tooShortOrBad);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code === 'INVALID_BANK_ACCOUNT' || res.code === 'MISSING_REQUIRED_FIELD', true);
  }

  for (const trivial of [
    '000000000',
    '000000000000000000',
    '1111111111',
    '999999999999',
    '123456789',
    '0123456789',
    '9876543210',
    '1212121212',
  ]) {
    const res = validateBankAccountNumber(trivial);
    assert.equal(res.ok, false, `Expected trivial rejection for ${trivial}`);
    if (!res.ok) assert.equal(res.code, 'TRIVIAL_BANK_ACCOUNT');
  }
});

test('[BANK-UPI-04] Strictly validates UPI VPAs and rejects uppercase, spaces, control chars, and injection', () => {
  for (const valid of ['alice@upi', 'arjun.kumar@okaxis', 'raj_01-hyd@paytm', '9876543210@ybl']) {
    const res = validateUpiVpa(valid);
    assert.equal(res.ok, true, `Expected valid VPA for ${valid}`);
  }

  const badVpas = [
    'Alice@upi', // uppercase local
    'alice@OKAXIS', // uppercase handle
    'alice @upi', // space
    ' alice@upi', // leading space
    'a@upi', // local too short (<2)
    'alice@u', // handle too short (<2)
    'alice@upi1', // digits in handle rejected
    'alice@ok.axis', // dot in handle rejected
    'alice;drop@upi', // SQL injection semicolon
    "a'or'1=1@upi", // quote injection
    '<script>@upi', // XSS angle brackets
    'alice@upi@ybl', // multiple @
    'alice..kumar@upi', // consecutive dots
    '.alice@upi', // leading dot
    'alice@upi\0', // null byte
    'alice\u202E@upi', // BiDi override
    `${'a'.repeat(65)}@upi`, // local > 64 chars
    `alice@${'a'.repeat(33)}`, // handle > 32 chars
  ];
  for (const bad of badVpas) {
    const res = validateUpiVpa(bad);
    assert.equal(res.ok, false, `Expected rejection for ${bad}`);
    if (!res.ok) {
      assert.equal(res.code, 'INVALID_UPI_VPA');
      assert.equal(res.message.includes(bad), false);
    }
  }
});

test('[BANK-UPI-05] Rejects WALLET and any non-Direct-DBT worker payout modes', () => {
  assert.deepEqual(validateDirectDbtPayoutMode('DIRECT_DBT_BANK'), {
    ok: true,
    value: 'DIRECT_DBT_BANK',
  });
  assert.deepEqual(validateDirectDbtPayoutMode('DIRECT_DBT_UPI'), {
    ok: true,
    value: 'DIRECT_DBT_UPI',
  });

  for (const forbiddenWallet of ['WALLET', 'wallet', 'WORKER_WALLET', 'CLOSED_WALLET']) {
    const res = validateDirectDbtPayoutMode(forbiddenWallet);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'WALLET_PAYOUT_FORBIDDEN');
  }

  for (const unknown of ['CASH', 'CHEQUE', '', 'DIRECT_DBT_BANK ', null]) {
    const res = validateDirectDbtPayoutMode(unknown);
    assert.equal(res.ok, false);
  }

  const walletBeneficiary = validateDirectDbtBeneficiary({
    payoutMode: 'WALLET',
    upiVpa: 'alice@upi',
  });
  assert.equal(walletBeneficiary.ok, false);
  if (!walletBeneficiary.ok) assert.equal(walletBeneficiary.code, 'WALLET_PAYOUT_FORBIDDEN');
});

test('[BANK-UPI-06] Deterministic non-reversible display masking produces ****1234 and a***@upi', () => {
  const acct = '987650011234';
  const maskedAcct1 = maskBankAccountNumber(acct);
  const maskedAcct2 = maskBankAccountNumber(acct);
  assert.equal(maskedAcct1, '****1234');
  assert.equal(maskedAcct1, maskedAcct2);
  assert.equal(maskedAcct1.includes('98765001'), false);

  const vpa = 'alice@upi';
  const maskedVpa1 = maskUpiVpa(vpa);
  const maskedVpa2 = maskUpiVpa(vpa);
  assert.equal(maskedVpa1, 'a***@upi');
  assert.equal(maskedVpa1, maskedVpa2);
  assert.equal(maskedVpa1.includes('alice'), false);
  assert.equal(maskUpiVpa('arjun.kumar@okaxis'), 'a***@okaxis');

  assert.throws(() => maskBankAccountNumber('0000000000'), BankUpiGuardError);
  assert.throws(() => maskUpiVpa('Bad@UPI'), BankUpiGuardError);
});

test('[BANK-UPI-07] Beneficiary validation emits only masked identifiers with zero raw leakage', () => {
  const rawAcct = '392847561091234';
  const rawIfsc = 'HDFC0004321';
  const bankRes = validateDirectDbtBeneficiary({
    payoutMode: 'DIRECT_DBT_BANK',
    ifsc: rawIfsc,
    accountNumber: rawAcct,
  });
  assert.equal(bankRes.ok, true);
  if (bankRes.ok) {
    assert.equal(bankRes.value.maskedTarget, '****1234');
    assert.equal(bankRes.value.accountLast4, '1234');
    assert.equal(bankRes.value.ifsc, rawIfsc);
    assert.equal(JSON.stringify(bankRes).includes(rawAcct), false);
  }

  const rawVpa = 'ramesh.steward@okicici';
  const upiRes = validateDirectDbtBeneficiary({
    payoutMode: 'DIRECT_DBT_UPI',
    upiVpa: rawVpa,
  });
  assert.equal(upiRes.ok, true);
  if (upiRes.ok) {
    assert.equal(upiRes.value.maskedTarget, 'r***@okicici');
    assert.equal(upiRes.value.upiHandle, 'okicici');
    assert.equal(JSON.stringify(upiRes).includes(rawVpa), false);
  }
});

test('[BANK-UPI-08] Zero raw bank/UPI leakage in validation errors or scrubbed log payloads', () => {
  const badAcct = '98765432109876543210'; // 20 digits
  const badIfsc = 'BADIFSC9999';
  const badVpa = 'LeakCheck@OKAXIS';

  const errBank = validateDirectDbtBeneficiary({
    payoutMode: 'DIRECT_DBT_BANK',
    ifsc: badIfsc,
    accountNumber: badAcct,
  });
  assert.equal(errBank.ok, false);
  assert.equal(JSON.stringify(errBank).includes(badIfsc), false);
  assert.equal(JSON.stringify(errBank).includes(badAcct), false);

  const errUpi = validateDirectDbtBeneficiary({
    payoutMode: 'DIRECT_DBT_UPI',
    upiVpa: badVpa,
  });
  assert.equal(errUpi.ok, false);
  assert.equal(JSON.stringify(errUpi).includes(badVpa), false);

  const rawLogLine =
    'Payout failed for accountNumber=50100234567890 ifsc=HDFC0001234 upi=ramesh.rao@okicici';
  const scrubbedText = scrubBankUpiLogText(rawLogLine);
  assert.equal(scrubbedText.includes('50100234567890'), false);
  assert.equal(scrubbedText.includes('HDFC0001234'), false);
  assert.equal(scrubbedText.includes('ramesh.rao@okicici'), false);
  assert.equal(scrubbedText.includes('****7890'), true);
  assert.equal(scrubbedText.includes('HDFC0******'), true);
  assert.equal(scrubbedText.includes('r***@okicici'), true);

  const scrubbedObj = sanitizeForBankUpiLogs({
    workerId: 'w-101',
    accountNumber: '50100234567890',
    upiVpa: 'alice@upi',
    ifsc: 'HDFC0001234',
    note: 'Retry on 50100234567890 / alice@upi',
  }) as Record<string, unknown>;
  const serialized = JSON.stringify(scrubbedObj);
  assert.equal(serialized.includes('50100234567890'), false);
  assert.equal(serialized.includes('alice@upi'), false);
  assert.equal(serialized.includes('HDFC0001234'), false);
  assert.equal(scrubbedObj.accountNumber, '****7890');
  assert.equal(scrubbedObj.upiVpa, 'a***@upi');
  assert.equal(scrubbedObj.ifsc, 'HDFC0******');
});
