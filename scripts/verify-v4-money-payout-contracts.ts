#!/usr/bin/env tsx
/**
 * [V4-MONEY-GUARD] Concrete CLI guard for the money, payout-instrument and GST-numbering contracts.
 *
 * Three STANDALONE_LIBRARY modules that the core API lane depends on semantically but never executed from a
 * runnable entry point:
 *
 *   - `server/v4MoneyContractGuard.ts`     — paise/BigInt source discipline
 *   - `server/v4BankUpiValidationGuard.ts` — Direct DBT payout instrument validation + log scrubbing
 *   - `server/v4GstInvoiceNumberingGuard.ts` — GST Rule 46 numbering, maker-checker reversal, MFA step-up
 *
 * This script executes all three against the real repository and against contract cases, so they become
 * GUARD_CLI modules with a verified call path instead of libraries that only their own unit tests touch.
 *
 * Usage:
 *   npm run verify:v4-money-payout-contracts
 *   tsx scripts/verify-v4-money-payout-contracts.ts --json
 *
 * Exit code: 0 when every check passes, 1 on the first FAIL (fail-closed by design).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_LEGACY_ALLOWLIST,
  scanDirectoryForMoneyViolations,
  scanFilesForMoneyViolations,
  type MoneyGuardScanReport,
} from '../server/v4MoneyContractGuard';
import {
  ALLOWED_DIRECT_DBT_MODES,
  isTrivialBankAccountSequence,
  maskBankAccountNumber,
  maskUpiVpa,
  sanitizeForBankUpiLogs,
  scrubBankUpiLogText,
  validateBankAccountNumber,
  validateDirectDbtBeneficiary,
  validateDirectDbtPayoutMode,
  validateIfsc,
  validateUpiVpa,
  type BankUpiValidationResult,
} from '../server/v4BankUpiValidationGuard';
import {
  GstInvoiceNumberingLedger,
  MAX_RULE46_DOC_NUMBER_LENGTH,
  MFA_STEP_UP_MAX_AGE_SECONDS,
  maskGstinLast4,
  parseStrictUtcIsoMs,
  resolveIndianFiscalYear,
  validateRule46DocumentNumber,
  verifyRegistrySnapshotDigest,
} from '../server/v4GstInvoiceNumberingGuard';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Local fail-closed helper; the explicit annotation is required for an TS assertion function. */
const assert: (condition: unknown, message: string) => asserts condition is true = (condition, message) => {
  if (condition !== true) throw new Error(message);
};

/** Reads an accepted validation result, failing the guard with the code it actually returned. */
function accepted<T>(res: BankUpiValidationResult<T>, label: string): T {
  if (res.ok !== true) throw new Error(`${label} — got rejection ${res.code} (${res.field})`);
  return res.value;
}

/** Reads a rejected validation result, asserting on its failure code. */
function rejected(res: BankUpiValidationResult<unknown>, label: string, code?: RegExp): string {
  if (res.ok !== false) throw new Error(`${label} — expected a rejection, got acceptance`);
  if (code !== undefined && !code.test(res.code)) {
    throw new Error(`${label} — code '${res.code}' does not match ${code}`);
  }
  return res.code;
}

/** Uniform view of a thrown guard error. */
function errorOf(err: unknown): { code: string; message: string } {
  const e = err as { code?: unknown; message?: unknown };
  return { code: String(e?.code ?? 'NO_CODE'), message: String(e?.message ?? String(err)) };
}

interface CheckResult {
  section: string;
  label: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

const results: CheckResult[] = [];

function record(section: string, label: string, run: () => string): void {
  try {
    results.push({ section, label, status: 'PASS', detail: run() });
  } catch (err) {
    results.push({
      section,
      label,
      status: 'FAIL',
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Throws with the failure code attached, so fail-closed cases assert on the code and nothing else. */
function expectErrorCode(
  label: string,
  run: () => unknown,
  codePattern: RegExp
): string {
  try {
    run();
  } catch (err) {
    const code = typeof (err as { code?: unknown }).code === 'string' ? String((err as { code?: string }).code) : '';
    assert(codePattern.test(code), `${label}: unexpected error code '${code}'`);
    return `${label} -> ${code}`;
  }
  throw new Error(`${label} did not fail closed (no throw)`);
}

// ---------------------------------------------------------------------------
// 1. Money contract
// ---------------------------------------------------------------------------

/**
 * Files the core API lane holds to an absolute standard: zero money-contract violations, no ratchet needed.
 * Every entry is a production file reached from `server/index.ts` or a statutory module.
 */
const ZERO_TOLERANCE_FILES: readonly string[] = [
  'server/index.ts',
  'server/productApi.ts',
  'server/v4StatutoryCompliancePipeline.ts',
  'server/v4GstInvoiceCalculator.ts',
  'server/v4TdsSection194cCalc.ts',
  'server/v4EpfoEsicStatutoryCalc.ts',
  'server/v4ShiftMinimumWageGuard.ts',
  'server/v4MultiCityTaxZoneResolver.ts',
  'server/v4StatutoryReturnFormatter.ts',
];

/**
 * Repo-wide ratchet. These are the counts observed on the integrated tree when this guard was introduced
 * (2027-01-01). The numbers are NOT an endorsement: they are inherited debt from other lanes. A change may
 * only ever lower them; raising one requires the owner to say so explicitly in the diff that touches it.
 */
const MONEY_RATCHET: Readonly<Record<'server' | 'src', { readonly total: number; readonly byCode: Record<string, number> }>> =
  {
    // 2027-01-02 (turn 3): lowered 181 -> 179 and UNSAFE_ZOD_PAISE_NUMBER 26 -> 24: waveIApi workerFeeDeduction
    // schemas now run exactNonNegativeLegacyPaise (exact, non-negative, safe integer). Lowering only.
    server: {
      total: 179,
      byCode: {
        RAW_NUMBER_PAISE_CAST: 9,
        PARSE_FLOAT_OR_INT_PAISE: 0,
        FORBIDDEN_BALANCE_FIELD: 2,
        NONZERO_WORKER_FEE_PAISE: 144,
        FLOAT_RUPEE_MATH: 0,
        UNSAFE_ZOD_PAISE_NUMBER: 24,
      },
    },
    // 2027-01-02: lowered 145 -> 141 after V4 buyer/admin amount panels moved from Number.parseInt to
    // strict parseStrictPaiseInput (removes 4 PARSE_FLOAT_OR_INT_PAISE). Lowering only; never raised.
    // 2027-01-02 (turn 2): lowered 141 -> 126 and FLOAT_RUPEE_MATH 26 -> 11 (decimalShift exact conversion).
    // 2027-01-02 (turn 3): lowered 126 -> 124 and FLOAT_RUPEE_MATH 11 -> 9: v1221MeetsTarget and the testSuite
    // 55% invariant now compare in BigInt. Remaining 9 FLOAT are src/views/CommercialView.tsx (owned by another
    // lane, untouched). Lowering only.
    src: {
      total: 124,
      byCode: {
        RAW_NUMBER_PAISE_CAST: 0,
        PARSE_FLOAT_OR_INT_PAISE: 0,
        FORBIDDEN_BALANCE_FIELD: 0,
        NONZERO_WORKER_FEE_PAISE: 44,
        FLOAT_RUPEE_MATH: 9,
        UNSAFE_ZOD_PAISE_NUMBER: 71,
      },
    },
  };

function scanDir(dir: 'server' | 'src'): MoneyGuardScanReport {
  return scanDirectoryForMoneyViolations(dir, { rootDir: ROOT });
}

record('money-contract', 'core lane files carry zero money-contract violations', () => {
  const inputs = ZERO_TOLERANCE_FILES.map((rel) => ({
    path: rel,
    content: fs.readFileSync(path.join(ROOT, rel), 'utf8'),
  }));
  assert(inputs.length === ZERO_TOLERANCE_FILES.length, 'every zero-tolerance file must be readable');
  const report = scanFilesForMoneyViolations(inputs, { rootDir: ROOT });
  const first = report.violations[0];
  assert(
    report.violations.length === 0,
    `expected zero violations, found ${report.violations.length} (first: ${first ? `${first.filePath}:${first.line} ${first.code}` : 'none'})`
  );
  return `${inputs.length} files, 0 violations across ${Object.keys(report.countsByCode).length} codes`;
});

record('money-contract', 'server/ money-violation count does not grow past its ratchet', () => {
  const report = scanDir('server');
  const limit = MONEY_RATCHET.server;
  assert(report.scannedFiles > 500, `scanner must actually walk server/, saw ${report.scannedFiles} files`);
  assert(report.violations.length <= limit.total, `server/ violations ${report.violations.length} > ratchet ${limit.total}`);
  for (const [code, allowed] of Object.entries(limit.byCode)) {
    const now = report.countsByCode[code as keyof typeof report.countsByCode] ?? 0;
    assert(now <= allowed, `server/ ${code} = ${now} exceeds ratchet ${allowed}`);
  }
  return `server/ ${report.violations.length} <= ${limit.total} (per-code within ratchet)`;
});

record('money-contract', 'src/ money-violation count does not grow past its ratchet', () => {
  const report = scanDir('src');
  const limit = MONEY_RATCHET.src;
  assert(report.scannedFiles > 200, `scanner must actually walk src/, saw ${report.scannedFiles} files`);
  assert(report.violations.length <= limit.total, `src/ violations ${report.violations.length} > ratchet ${limit.total}`);
  for (const [code, allowed] of Object.entries(limit.byCode)) {
    const now = report.countsByCode[code as keyof typeof report.countsByCode] ?? 0;
    assert(now <= allowed, `src/ ${code} = ${now} exceeds ratchet ${allowed}`);
  }
  return `src/ ${report.violations.length} <= ${limit.total} (per-code within ratchet)`;
});

record('money-contract', 'the legacy money allowlist is honoured and cannot widen silently', () => {
  const report = scanDir('src');
  assert(
    report.skippedAllowlistedFiles.length === DEFAULT_LEGACY_ALLOWLIST.length,
    `expected ${DEFAULT_LEGACY_ALLOWLIST.length} allowlisted file(s) to be skipped, saw ${report.skippedAllowlistedFiles.length}`
  );
  for (const entry of DEFAULT_LEGACY_ALLOWLIST) {
    assert(
      report.skippedAllowlistedFiles.some((p) => p.endsWith(entry.split('/').pop() ?? entry)),
      `allowlisted legacy money file ${entry} was not reported as skipped`
    );
  }
  return `allowlist frozen at ${DEFAULT_LEGACY_ALLOWLIST.join(', ')}`;
});

// ---------------------------------------------------------------------------
// 2. Bank / UPI Direct DBT payout instruments
// ---------------------------------------------------------------------------

const VALID_IFSC = 'HDFC0001234';
const VALID_ACCOUNT = '50100123456789';
const VALID_VPA = 'worker.finance@okhdfc';

record('bank-upi', 'only the two Direct DBT modes are permitted — no wallet path exists', () => {
  const modes = [...ALLOWED_DIRECT_DBT_MODES].sort().join(',');
  assert(modes === 'DIRECT_DBT_BANK,DIRECT_DBT_UPI', `unexpected payout mode set ${modes}`);
  rejected(validateDirectDbtPayoutMode('WALLET'), 'WALLET must be forbidden', /WALLET_PAYOUT_FORBIDDEN/);
  rejected(validateDirectDbtPayoutMode('NEFT'), 'NEFT must be rejected as a mode', /INVALID_PAYOUT_MODE/);
  rejected(validateDirectDbtPayoutMode(''), 'a blank mode string is not an allowed mode', /INVALID_PAYOUT_MODE/);
  rejected(validateDirectDbtPayoutMode(undefined), 'a missing mode must not pass', /MISSING_REQUIRED_FIELD/);
  rejected(validateDirectDbtPayoutMode('  WALLET  '), 'whitespace padding must not smuggle a mode through', /INVALID_PAYOUT_MODE|WALLET_PAYOUT_FORBIDDEN/);
  assert(
    accepted(validateDirectDbtPayoutMode('DIRECT_DBT_UPI'), 'DIRECT_DBT_UPI must be permitted') === 'DIRECT_DBT_UPI',
    'the accepted mode must be returned verbatim'
  );
  return `modes=[${modes}], WALLET->WALLET_PAYOUT_FORBIDDEN, NEFT/blank->INVALID_PAYOUT_MODE`;
});

record('bank-upi', 'IFSC accepts the strict 11-character shape and rejects lookalikes', () => {
  const ok = accepted(validateIfsc(VALID_IFSC), 'a canonical IFSC must be accepted unchanged');
  assert(ok === VALID_IFSC, 'the accepted IFSC must be returned verbatim');
  for (const bad of ['HDFC1001234', 'hdfc0001234', 'HDFC000123', 'HDFC00012345', 'HDFC 0001234', 'HDFC\u200f0001234']) {
    rejected(validateIfsc(bad), `IFSC '${bad}' must be rejected as INVALID_IFSC`, /INVALID_IFSC/);
  }
  rejected(validateIfsc(undefined), 'a missing IFSC must not pass', /MISSING_REQUIRED_FIELD/);
  return '1 accepted, 6 malformed + 1 missing rejected with INVALID_IFSC / MISSING_REQUIRED_FIELD';
});

record('bank-upi', 'bank accounts need 9-18 digits and no trivial digit sequences', () => {
  const ok = accepted(validateBankAccountNumber(VALID_ACCOUNT), 'a canonical account number must validate');
  assert(ok.last4 === VALID_ACCOUNT.slice(-4), 'last4 must be the real tail');
  assert(ok.masked.startsWith('****'), `mask must hide the prefix, got ${ok.masked}`);
  assert(!ok.masked.includes(VALID_ACCOUNT.slice(0, -4)), 'mask must not leak the body');
  assert(ok.digitLength === VALID_ACCOUNT.length, 'digit length must be reported');
  for (const bad of ['12345678', '1234567890123456789', '5010 0123 4567', '5010012345678x']) {
    rejected(validateBankAccountNumber(bad), `account '${bad}' must be invalid`, /INVALID_BANK_ACCOUNT/);
  }
  for (const trivial of ['000000000', '1111111111', '999999999999', '1212121212', '1234567890', '0987654321']) {
    assert(isTrivialBankAccountSequence(trivial), `${trivial} must be classified trivial`);
    rejected(validateBankAccountNumber(trivial), `trivial account '${trivial}' must fail closed`, /TRIVIAL_BANK_ACCOUNT/);
  }
  return '1 masked accept, 4 malformed, 6 trivial sequences rejected';
});

record('bank-upi', 'UPI VPAs are lower-case-handle only and mask the handle', () => {
  const ok = accepted(validateUpiVpa(VALID_VPA), 'a canonical VPA must validate');
  assert(!ok.masked.includes('worker.finance'), `VPA mask leaked the handle: ${ok.masked}`);
  assert(ok.handle === 'okhdfc', `handle should be the PSP tail, got ${ok.handle}`);
  for (const bad of ['Worker.Finance@okhdfc', 'no-at-symbol', 'a@b', '@okhdfc', 'x'.repeat(70) + '@okhdfc', 'vpa@1234']) {
    rejected(validateUpiVpa(bad), `VPA '${bad}' must be rejected`, /INVALID_UPI_VPA|MISSING_REQUIRED_FIELD/);
  }
  return `1 accepted (masked ${ok.masked}), 6 malformed rejected`;
});

record('bank-upi', 'beneficiary validation is mode-driven and never echoes the raw instrument', () => {
  const bankRes = validateDirectDbtBeneficiary({
    payoutMode: 'DIRECT_DBT_BANK',
    ifsc: VALID_IFSC,
    accountNumber: VALID_ACCOUNT,
  });
  const bank = accepted(bankRes, 'a complete bank beneficiary must validate');
  assert(bank.maskedTarget === maskBankAccountNumber(VALID_ACCOUNT), 'masked target must use the library mask');
  assert(!JSON.stringify(bank).includes(VALID_ACCOUNT), 'raw account digits must never appear in the summary');
  const upi = accepted(
    validateDirectDbtBeneficiary({ payoutMode: 'DIRECT_DBT_UPI', upiVpa: VALID_VPA }),
    'a complete UPI beneficiary must validate'
  );
  assert(!JSON.stringify(upi).includes(VALID_VPA), 'raw VPA must never appear in the summary');
  rejected(
    validateDirectDbtBeneficiary({ payoutMode: 'DIRECT_DBT_BANK', ifsc: VALID_IFSC }),
    'bank mode without an account must fail',
    /MISSING_REQUIRED_FIELD/
  );
  rejected(
    validateDirectDbtBeneficiary({ payoutMode: 'DIRECT_DBT_UPI', ifsc: VALID_IFSC, accountNumber: VALID_ACCOUNT }),
    'UPI mode without a VPA must fail',
    /MISSING_REQUIRED_FIELD/
  );
  rejected(
    validateDirectDbtBeneficiary({ payoutMode: 'WALLET', upiVpa: VALID_VPA }),
    'wallet cannot be rescued by a valid VPA',
    /WALLET_PAYOUT_FORBIDDEN/
  );
  return `bank=${bank.maskedTarget} upi=${upi.maskedTarget}, 3 fail-closed shapes`;
});

record('bank-upi', 'log scrubbing redacts instruments from unstructured text', () => {
  const noisy = `payout failed for ${VALID_ACCOUNT} via ${VALID_IFSC} to ${VALID_VPA} (ref PAYOUT-88)`;
  const scrubbed = scrubBankUpiLogText(noisy);
  assert(!scrubbed.includes(VALID_ACCOUNT), `account number survived the scrub: ${scrubbed}`);
  assert(!scrubbed.includes(VALID_VPA), `VPA survived the scrub: ${scrubbed}`);
  assert(!scrubbed.includes(VALID_IFSC), `IFSC survived the scrub: ${scrubbed}`);
  assert(scrubbed.includes('PAYOUT-88'), 'a safe reference must not be scrubbed');
  const nested = sanitizeForBankUpiLogs({
    level: 'error',
    meta: { accountNumber: VALID_ACCOUNT, upiVpa: VALID_VPA, ifsc: VALID_IFSC, note: 'ok' },
  });
  const serialised = JSON.stringify(nested);
  assert(!serialised.includes(VALID_ACCOUNT), 'nested account number not sanitised');
  assert(!serialised.includes(VALID_VPA), 'nested VPA not sanitised');
  assert(serialised.includes('"note":"ok"'), 'non-instrument fields must survive sanitisation');
  assert(maskUpiVpa(VALID_VPA) !== VALID_VPA, 'maskUpiVpa must not be an identity function');
  return `scrubbed -> ${scrubbed.slice(0, 64)}…`;
});

// ---------------------------------------------------------------------------
// 3. GST Rule 46 numbering ledger
// ---------------------------------------------------------------------------

const SUPPLIER_GSTIN = '29AABCS1234F1Z5';

record('gst-numbering', 'Rule 46 caps the document number at 16 chars with a strict charset', () => {
  assert(MAX_RULE46_DOC_NUMBER_LENGTH === 16, 'Rule 46 limit must stay 16 characters');
  assert(validateRule46DocumentNumber('INV/2027/0001') === 'INV/2027/0001', 'canonical number must pass unchanged');
  assert(validateRule46DocumentNumber('  A1/B2-C3  ') === 'A1/B2-C3', 'surrounding whitespace must be trimmed');
  expectErrorCode('over-long number', () => validateRule46DocumentNumber('INV/2027/0000000001'), /RULE46_LENGTH_EXCEEDED/);
  expectErrorCode('bad charset', () => validateRule46DocumentNumber('INV#2027$1'), /RULE46_INVALID_CHARSET/);
  expectErrorCode('blank', () => validateRule46DocumentNumber('   '), /RULE46_INVALID_CHARSET/);
  expectErrorCode('non-string', () => validateRule46DocumentNumber(20270001), /MALFORMED_INPUT/);
  expectErrorCode('control chars', () => validateRule46DocumentNumber('INV\u00002027'), /MALFORMED_INPUT/);
  return `limit ${MAX_RULE46_DOC_NUMBER_LENGTH}, 2 accepted, 5 fail-closed`;
});

record('gst-numbering', 'Indian fiscal year rolls on 1 April IST, not 1 January UTC', () => {
  // 1 April 00:00 IST == 31 March 18:30 UTC: that instant, and not one second either side, starts FY27-28.
  assert(resolveIndianFiscalYear('2027-03-31T18:29:59.999Z') === 'FY2026-27', 'the last IST millisecond of FY26-27 must stay in FY26-27');
  assert(resolveIndianFiscalYear('2027-03-31T18:30:00.000Z') === 'FY2027-28', '00:00:00 IST on 1 April must open FY27-28');
  assert(resolveIndianFiscalYear('2027-04-01T00:00:00.000Z') === 'FY2027-28', '00:00 UTC on 1 Apr is 05:30 IST — new FY');
  assert(resolveIndianFiscalYear('2027-01-15T00:00:00.000Z') === 'FY2026-27', 'January belongs to the FY that started in April');
  assert(resolveIndianFiscalYear('2026-12-31T23:59:59.000Z') === 'FY2026-27', 'year-end UTC must not flip the FY');
  expectErrorCode('non-ISO timestamp', () => parseStrictUtcIsoMs('2027-13-45T00:00:00Z', 'issuedAtUtcIso'), /INVALID_TIMESTAMP/);
  expectErrorCode('naive datetime', () => parseStrictUtcIsoMs('2027-01-15 10:00:00', 'issuedAtUtcIso'), /INVALID_TIMESTAMP/);
  expectErrorCode('epoch number', () => parseStrictUtcIsoMs(1767225600000, 'issuedAtUtcIso'), /INVALID_TIMESTAMP/);
  return 'FY boundary pinned across 5 timestamps, 3 malformed rejected';
});

record('gst-numbering', 'GSTIN is masked in every surfaced string', () => {
  const masked = maskGstinLast4(SUPPLIER_GSTIN);
  assert(masked !== SUPPLIER_GSTIN, 'masking must change the value');
  assert(!masked.includes(SUPPLIER_GSTIN.slice(2, 10)), `mask leaked the PAN block: ${masked}`);
  const ledger = new GstInvoiceNumberingLedger();
  try {
    ledger.issueDocument({
      tenantId: 'tenant-0001',
      supplierGstin: 'BADGSTIN',
      docType: 'TAX_INVOICE',
      documentNumber: 'INV/2027/0001',
      sequenceNumber: 1,
      issuedAtUtcIso: '2027-01-15T00:00:00.000Z',
      issuerActorId: 'user-issuer-1',
      issuerRole: 'ADMIN',
      totalInvoicePaise: 100000n,
    });
    throw new Error('an invalid GSTIN must never be issued');
  } catch (err) {
    const { code, message } = errorOf(err);
    assert(code === 'INVALID_GSTIN', `expected INVALID_GSTIN, got ${code}`);
    assert(!message.includes('BADGSTIN'), `the rejected GSTIN must not be echoed back: ${message}`);
  }
  return `mask '${masked}', error messages carry no raw GSTIN`;
});

record('gst-numbering', 'the ledger issues sequentially and refuses gaps, regressions and duplicates', () => {
  const ledger = new GstInvoiceNumberingLedger();
  const base = {
    tenantId: 'tenant-0001',
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE' as const,
    issuedAtUtcIso: '2027-01-15T00:00:00.000Z',
    issuerActorId: 'user-issuer-1',
    issuerRole: 'ADMIN' as const,
    totalInvoicePaise: 8496000n,
  };
  const first = ledger.issueDocument({ ...base, documentNumber: 'INV/0001', sequenceNumber: 1 });
  assert(first.fiscalYear === 'FY2026-27', 'a January invoice belongs to FY2026-27');
  assert(first.status === 'ISSUED', 'a new invoice is ISSUED');
  assert(first.totalInvoicePaise === '8496000', 'paise must be serialised as an exact string, never a float');
  assert(!JSON.stringify(first).includes(SUPPLIER_GSTIN), 'records must not store the raw supplier GSTIN');
  const second = ledger.issueDocument({ ...base, documentNumber: 'INV/0002', sequenceNumber: 2 });
  assert(second.sequenceNumber === 2, 'sequence must advance');
  expectErrorCode('duplicate number', () => ledger.issueDocument({ ...base, documentNumber: 'INV/0001', sequenceNumber: 3 }), /DUPLICATE_INVOICE_NUMBER/);
  expectErrorCode('sequence gap', () => ledger.issueDocument({ ...base, documentNumber: 'INV/0099', sequenceNumber: 99 }), /SEQUENCE_GAP_DETECTED/);
  expectErrorCode('sequence regression', () => ledger.issueDocument({ ...base, documentNumber: 'INV/0003', sequenceNumber: 1 }), /SEQUENCE_REGRESSION_DETECTED/);
  expectErrorCode('worker may not issue', () => ledger.issueDocument({ ...base, documentNumber: 'INV/0004', sequenceNumber: 3, issuerRole: 'WORKER' }), /ISSUER_NOT_ALLOWED/);
  expectErrorCode('unknown role', () => ledger.issueDocument({ ...base, documentNumber: 'INV/0004', sequenceNumber: 3, issuerRole: 'AUDITOR' }), /UNAUTHORIZED_ROLE/);
  expectErrorCode('zero paise', () => ledger.issueDocument({ ...base, documentNumber: 'INV/0004', sequenceNumber: 3, totalInvoicePaise: 0n }), /MALFORMED_INPUT/);
  expectErrorCode('float paise', () => ledger.issueDocument({ ...base, documentNumber: 'INV/0004', sequenceNumber: 3, totalInvoicePaise: 8496000.5 as unknown as bigint }), /MALFORMED_INPUT/);
  return `issued ${first.documentNumber}, ${second.documentNumber}; 8 fail-closed rejections`;
});

function ledger2IssueOverValue(ledger: GstInvoiceNumberingLedger): void {
  ledger.issueDocument({
    tenantId: 'tenant-0001',
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'CREDIT_NOTE',
    documentNumber: 'CN/0101',
    sequenceNumber: 2,
    issuedAtUtcIso: '2027-01-15T10:00:00.000Z',
    issuerActorId: 'user-issuer-1',
    issuerRole: 'ADMIN',
    totalInvoicePaise: 500001n,
    originalInvoiceNumber: 'INV/0100',
  });
}

record('gst-numbering', 'a GST invoice can only be reversed by a maker-checker credit note with fresh MFA', () => {
  const ledger = new GstInvoiceNumberingLedger();
  const issued = ledger.issueDocument({
    tenantId: 'tenant-0001',
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: 'INV/0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2027-01-15T00:00:00.000Z',
    issuerActorId: 'user-issuer-1',
    issuerRole: 'ADMIN',
    totalInvoicePaise: 8496000n,
  });
  ledger.issueDocument({
    tenantId: 'tenant-0001',
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'CREDIT_NOTE',
    documentNumber: 'CN/0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2027-01-16T00:00:00.000Z',
    issuerActorId: 'user-issuer-1',
    issuerRole: 'ADMIN',
    totalInvoicePaise: 8496000n,
    originalInvoiceNumber: issued.documentNumber,
  });
  const freshMfa = new Date(Date.parse(issued.issuedAtUtcIso) + 60_000).toISOString();
  const cancelled = ledger.cancelInvoiceWithCreditNote({
    tenantId: 'tenant-0001',
    supplierGstin: SUPPLIER_GSTIN,
    fiscalYear: issued.fiscalYear,
    documentNumber: issued.documentNumber,
    reversalCreditNoteNumber: 'CN/0001',
    checkerActorId: 'user-checker-2',
    checkerRole: 'BUYER',
    checkerMfaStepUpVerified: true,
    checkerMfaVerifiedAtUtcIso: freshMfa,
    cancelledAtUtcIso: new Date(Date.parse(freshMfa) + 1000).toISOString(),
  });
  assert(cancelled.status === 'CANCELLED_REVERSED', 'a valid reversal flips the status');
  assert(cancelled.linkedReversalCreditNote === 'CN/0001', 'the credit note must be linked on the invoice');
  assert(cancelled.cancelledByActorId === 'user-checker-2', 'the checker must be recorded as the cancelling actor');

  const now = Date.now();
  const at = (offsetSec: number): string => new Date(now + offsetSec * 1000).toISOString();
  const live = new GstInvoiceNumberingLedger();
  const liveInvoice = live.issueDocument({
    tenantId: 'tenant-0001',
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: 'INV/0100',
    sequenceNumber: 1,
    issuedAtUtcIso: at(-3600),
    issuerActorId: 'user-issuer-1',
    issuerRole: 'ADMIN',
    totalInvoicePaise: 500000n,
  });
  live.issueDocument({
    tenantId: 'tenant-0001',
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'CREDIT_NOTE',
    documentNumber: 'CN/0100',
    sequenceNumber: 1,
    issuedAtUtcIso: at(-1800),
    issuerActorId: 'user-issuer-1',
    issuerRole: 'ADMIN',
    totalInvoicePaise: 500000n,
    originalInvoiceNumber: 'INV/0100',
  });
  // An over-value reversal is refused somewhere on the path: either at issue time or when it is applied.
  let overValueOutcome: string;
  try {
    ledger2IssueOverValue(live);
    overValueOutcome = 'issueDocument accepted an over-value credit note — checking the cancel path';
    live.cancelInvoiceWithCreditNote({
      tenantId: 'tenant-0001',
      supplierGstin: SUPPLIER_GSTIN,
      fiscalYear: liveInvoice.fiscalYear,
      documentNumber: liveInvoice.documentNumber,
      reversalCreditNoteNumber: 'CN/0101',
      checkerActorId: 'user-checker-2',
      checkerRole: 'BUYER',
      checkerMfaStepUpVerified: true,
      checkerMfaVerifiedAtUtcIso: at(-10),
      cancelledAtUtcIso: at(0),
    });
    throw new Error('an over-value credit note reversed a smaller invoice');
  } catch (err) {
    const code = String((err as { code?: string }).code ?? '');
    assert(/CREDIT_NOTE_VALUE_EXCEEDS_INVOICE|MALFORMED_INPUT/.test(code), `over-value reversal surfaced ${code}`);
    overValueOutcome = code;
  }
  const cancelBase = {
    tenantId: 'tenant-0001',
    supplierGstin: SUPPLIER_GSTIN,
    fiscalYear: liveInvoice.fiscalYear,
    documentNumber: liveInvoice.documentNumber,
    reversalCreditNoteNumber: 'CN/0100',
  };
  expectErrorCode('maker == checker', () => live.cancelInvoiceWithCreditNote({
    ...cancelBase, checkerActorId: 'user-issuer-1', checkerRole: 'ADMIN', checkerMfaStepUpVerified: true,
    checkerMfaVerifiedAtUtcIso: at(-10), cancelledAtUtcIso: at(0),
  }), /MAKER_CHECKER_CONFLICT|ISSUER_NOT_ALLOWED/);
  expectErrorCode('missing MFA step-up', () => live.cancelInvoiceWithCreditNote({
    ...cancelBase, checkerActorId: 'user-checker-2', checkerRole: 'BUYER', checkerMfaStepUpVerified: false,
    checkerMfaVerifiedAtUtcIso: at(-10), cancelledAtUtcIso: at(0),
  }), /MFA_STEP_UP_REQUIRED/);
  expectErrorCode('stale MFA step-up', () => live.cancelInvoiceWithCreditNote({
    ...cancelBase, checkerActorId: 'user-checker-2', checkerRole: 'BUYER', checkerMfaStepUpVerified: true,
    checkerMfaVerifiedAtUtcIso: at(-(MFA_STEP_UP_MAX_AGE_SECONDS + 60)), cancelledAtUtcIso: at(0),
  }), /MFA_STEP_UP_EXPIRED/);
  expectErrorCode('post-dated MFA step-up', () => live.cancelInvoiceWithCreditNote({
    ...cancelBase, checkerActorId: 'user-checker-2', checkerRole: 'BUYER', checkerMfaStepUpVerified: true,
    checkerMfaVerifiedAtUtcIso: at(3600), cancelledAtUtcIso: at(0),
  }), /MFA_STEP_UP_EXPIRED/);
  expectErrorCode('worker cannot check', () => live.cancelInvoiceWithCreditNote({
    ...cancelBase, checkerActorId: 'user-checker-3', checkerRole: 'WORKER', checkerMfaStepUpVerified: true,
    checkerMfaVerifiedAtUtcIso: at(-10), cancelledAtUtcIso: at(0),
  }), /CHECKER_NOT_ALLOWED/);
  expectErrorCode('unknown invoice', () => live.cancelInvoiceWithCreditNote({
    ...cancelBase, documentNumber: 'INV/9999', checkerActorId: 'user-checker-2', checkerRole: 'BUYER',
    checkerMfaStepUpVerified: true, checkerMfaVerifiedAtUtcIso: at(-10), cancelledAtUtcIso: at(0),
  }), /ORIGINAL_INVOICE_NOT_FOUND/);
  const reversed = live.cancelInvoiceWithCreditNote({
    ...cancelBase, checkerActorId: 'user-checker-2', checkerRole: 'BUYER', checkerMfaStepUpVerified: true,
    checkerMfaVerifiedAtUtcIso: at(-10), cancelledAtUtcIso: at(0),
  });
  assert(reversed.status === 'CANCELLED_REVERSED', 'the backing credit note must complete the reversal');
  expectErrorCode('double reversal', () => live.cancelInvoiceWithCreditNote({
    ...cancelBase, checkerActorId: 'user-checker-3', checkerRole: 'ADMIN', checkerMfaStepUpVerified: true,
    checkerMfaVerifiedAtUtcIso: at(-5), cancelledAtUtcIso: at(0),
  }), /INVOICE_ALREADY_CANCELLED/);
  expectErrorCode('hard delete is forbidden', () => live.forbidHardDeleteDocument('INV/0100'), /HARD_DELETE_FORBIDDEN/);
  return `1 reversal + 9 fail-closed paths incl. over-value CN (${overValueOutcome}), MFA window ${MFA_STEP_UP_MAX_AGE_SECONDS}s`;
});

record('gst-numbering', 'the snapshot digest binds the document list and fails on tampering', () => {
  const ledger = new GstInvoiceNumberingLedger();
  ledger.issueDocument({
    tenantId: 'tenant-0001',
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: 'INV/0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2027-01-15T00:00:00.000Z',
    issuerActorId: 'user-issuer-1',
    issuerRole: 'ADMIN',
    totalInvoicePaise: 8496000n,
  });
  const snapshot = ledger.exportSnapshot();
  assert(snapshot.documentCount === 1, 'snapshot must carry the issued document');
  assert(verifyRegistrySnapshotDigest(snapshot) === true, 'a fresh snapshot digest must verify');
  const tamperedAmount = { ...snapshot, documents: [{ ...snapshot.documents[0], totalInvoicePaise: '1' }] };
  assert(verifyRegistrySnapshotDigest(tamperedAmount) === false, 'a re-written paise value must break the digest');
  const tamperedCount = { ...snapshot, documentCount: 9 };
  assert(verifyRegistrySnapshotDigest(tamperedCount) === false, 'documentCount must be bound to the list');
  const reissued = ledger.exportSnapshot();
  assert(reissued.digestSha256 === snapshot.digestSha256, 'exporting the same ledger twice must be deterministic');
  assert(/^[0-9a-f]{64}$/.test(snapshot.digestSha256), 'digest must be a lowercase sha256 hex');
  return `digest ${snapshot.digestSha256.slice(0, 16)}…, 2 tamper cases detected`;
});

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const failed = results.filter((r) => r.status === 'FAIL');
const jsonMode = process.argv.includes('--json');

if (jsonMode) {
  process.stdout.write(
    `${JSON.stringify(
      {
        guard: 'v4-money-payout-contracts',
        passed: results.length - failed.length,
        failed: failed.length,
        total: results.length,
        sections: [...new Set(results.map((r) => r.section))],
        results,
      },
      null,
      2
    )}\n`
  );
} else {
  for (const r of results) {
    process.stdout.write(`${r.status.padEnd(4)} [${r.section}] ${r.label} — ${r.detail}\n`);
  }
  process.stdout.write(
    `\nV4 MONEY & PAYOUT CONTRACT GUARD: ${results.length - failed.length}/${results.length} checks passed across bank/UPI, GST numbering and paise discipline\n`
  );
}

if (failed.length > 0) process.exitCode = 1;
