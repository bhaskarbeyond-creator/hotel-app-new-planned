import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NAVIGATION_MANIFEST } from '../src/navigation/manifest';
import * as Gm25Payments from '../src/components/gm25/payments';
import {
  GM25_PAYMENTS_DESTINATIONS,
  WORKER_FEE_PAISE_BIGINT,
  WORKER_WALLET_SUPPORTED,
  computeWorkerNetDbtPaise,
  detectRawPaymentPii,
  formatBigIntInrPaise,
  formatPaymentsResourceError,
  resolveBuyerInvoiceSettlementStatus,
  resolveProviderSettlementStatus,
  sanitizePaymentDisplayRef,
  sumBigIntPaise,
} from '../src/components/gm25/payments';

const ROOT = process.cwd();
const SELF_PATH = path.join(ROOT, 'server', 'v4Gm25Payments.test.ts');

const PAYMENTS_FILES = [
  'src/components/gm25/payments/index.ts',
  'src/components/gm25/payments/paymentsShared.tsx',
  'src/components/gm25/payments/BuyerInvoicesPaymentStatusPanel.tsx',
  'src/components/gm25/payments/AgencySettlementsSummaryPanel.tsx',
  'src/components/gm25/payments/WorkerEarningsStatementsPanel.tsx',
  'src/components/gm25/payments/WorkerEarningsZeroFeePanel.tsx',
  'src/components/gm25/payments/WorkerEarningsStatusPanel.tsx',
] as const;

const PANEL_FILES = PAYMENTS_FILES.slice(2);

const DARK_CLASS_RE = new RegExp('(?:^|[\\s"\'`])' + 'da' + 'rk:');
const FORBIDDEN_ROLE_RE = new RegExp('\\b' + 'SYS' + 'TEM\\b');
const LEGACY_PILOT_PHRASE = new RegExp(`${'Viz' + 'ag'}\\s+Pi` + 'lot', 'i');
const WEAK_PRNG_RE = new RegExp('Math\\.' + 'random');
const SILENT_CATCH_RE = new RegExp('\\.cat' + 'ch\\(\\s*\\(\\)\\s*=>\\s*\\{\\s*\\}\\s*\\)');
const STORAGE_RE = new RegExp('\\b(local' + 'Storage|session' + 'Storage)\\s*\\.');
const WINDOW_OPEN_RE = new RegExp('\\bwindow\\.' + 'open\\b');
const FLOAT_DIV_100_RE = new RegExp('\\s/' + '\\s*100(?![0-9n])');

test('[PACK-W116-01] GM25 payments barrel exports all 5 typed panels matching manifest destinations', () => {
  const expectedDestinationIds = [
    'buyer.invoices.payment-status',
    'agency.settlements.summary',
    'worker.earnings.statements',
    'worker.earnings.zero-fee',
    'worker.earnings.status',
  ] as const;

  const manifestDestIds = new Set(
    NAVIGATION_MANIFEST.flatMap((mod) => mod.destinations.map((dest) => dest.id))
  );

  for (const destId of expectedDestinationIds) {
    assert.ok(manifestDestIds.has(destId), `Manifest must contain destination ${destId}`);
    const exportName = GM25_PAYMENTS_DESTINATIONS[destId];
    assert.ok(exportName, `GM25_PAYMENTS_DESTINATIONS must map ${destId}`);
    assert.equal(
      typeof (Gm25Payments as Record<string, unknown>)[exportName],
      'function',
      `Barrel must export function component ${exportName}`
    );
  }
});

test('[PACK-W116-02] Pure BigInt paise INR math preserves precision and contains zero float division', () => {
  assert.equal(formatBigIntInrPaise(0n), '₹0.00');
  assert.equal(formatBigIntInrPaise(150930n), '₹1,509.30');
  assert.equal(formatBigIntInrPaise(100000n, false), '₹1,000');
  assert.equal(formatBigIntInrPaise(-505n), '-₹5.05');

  // Beyond Number.MAX_SAFE_INTEGER: 9007199254740993 paise -> exact .93 (float would round to .92!)
  assert.equal(formatBigIntInrPaise(9007199254740993n), '₹9,00,71,99,25,47,409.93');

  const batchTotal = sumBigIntPaise(
    [{ p: 125000 }, { p: 37505 }, { p: 9007199254740000n }],
    (row) => row.p
  );
  assert.equal(batchTotal, 9007199254902505n);

  const allPaths = [...PAYMENTS_FILES.map((p) => path.join(ROOT, p)), SELF_PATH];
  for (const absPath of allPaths) {
    const rel = path.relative(ROOT, absPath);
    const src = fs.readFileSync(absPath, 'utf8');
    assert.equal(
      FLOAT_DIV_100_RE.test(src),
      false,
      `${rel} must use BigInt 100n arithmetic with zero float division`
    );
  }
});

test('[PACK-W116-03] ₹0 worker fee forever, NO worker wallet, and honest PENDING PROVIDER CONFIRMATION', () => {
  assert.equal(WORKER_FEE_PAISE_BIGINT, 0n);
  assert.equal(WORKER_WALLET_SUPPORTED, false);

  const net = computeWorkerNetDbtPaise(125000n, 25000n);
  assert.equal(net.workerFeePaise, 0n);
  assert.equal(net.walletSupported, false);
  assert.equal(net.netDbtPaise, 150000n);

  assert.throws(() => computeWorkerNetDbtPaise(-1n, 0n), RangeError);

  assert.equal(
    resolveProviderSettlementStatus('PAID', false, 'UTR****9912'),
    'PENDING PROVIDER CONFIRMATION'
  );
  assert.equal(
    resolveProviderSettlementStatus('PAID', true, null),
    'PENDING PROVIDER CONFIRMATION'
  );
  assert.equal(
    resolveProviderSettlementStatus('PAID', true, 'UTR****9912'),
    'PROVIDER CONFIRMED'
  );
  assert.equal(
    resolveProviderSettlementStatus('FAILED', false, null),
    'TRANSFER FAILED — RETRY QUEUED'
  );

  assert.equal(
    resolveBuyerInvoiceSettlementStatus('FINANCE_APPROVED'),
    'FINANCE APPROVED · PENDING PROVIDER CONFIRMATION'
  );
  assert.equal(resolveBuyerInvoiceSettlementStatus('DISPUTED'), 'DISPUTED — SETTLEMENT HOLD');
  assert.equal(resolveBuyerInvoiceSettlementStatus(null), 'PENDING SHIFT CLOSE SIGN-OFF');
});

test('[PACK-W116-04] Fail-closed PII guard blocks raw bank/PAN/Aadhaar/phone and sanitizes 401/503 errors', () => {
  for (const rawSecret of [
    '2345 6789 0123',
    'ABCDE1234F',
    '9876543210',
    '12345678901234',
  ]) {
    assert.notEqual(
      detectRawPaymentPii(rawSecret),
      null,
      'Raw bank/statutory PII must be blocked'
    );
    const redacted = sanitizePaymentDisplayRef(rawSecret);
    assert.match(redacted, /^••••\s+.{4}$/);
    assert.equal(redacted.includes(rawSecret.replace(/\s+/g, '')), false);
  }

  for (const cleanMasked of ['****4321', '****6789@okaxis', 'UTR****9912']) {
    assert.equal(detectRawPaymentPii(cleanMasked), null);
    assert.equal(sanitizePaymentDisplayRef(cleanMasked), cleanMasked);
  }

  assert.match(
    formatPaymentsResourceError({ status: 'error', errorCode: 'HTTP_401', error: '' }) ?? '',
    /HTTP_401:.*sign in/i
  );
  assert.match(
    formatPaymentsResourceError({ status: 'error', errorCode: 'HTTP_503', error: '' }) ?? '',
    /HTTP_503:.*unavailable/i
  );
  const scrubbed = formatPaymentsResourceError({
    status: 'error',
    errorCode: 'HTTP_500',
    error: 'SELECT * FROM bookings WHERE bearer eyJhbGciOiJIUzI1NiJ9',
  });
  assert.ok(scrubbed);
  assert.equal(/select\s+\*|eyJhbGci/i.test(scrubbed), false);
});

test('[PACK-W116-05] All 5 panels enforce Light Mode, zero mock arrays, WCAG landmarks, min-44px & zero wallet', () => {
  const sharedSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/gm25/payments/paymentsShared.tsx'),
    'utf8'
  );
  assert.match(sharedSrc, /min-h-11/, 'paymentsShared retry buttons must preserve >=44px touch targets');

  for (const relPath of PANEL_FILES) {
    const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    assert.match(src, /previewData:\s*null/, `${relPath} must pass previewData: null`);
    assert.match(src, /PaymentsErrorBanner/, `${relPath} must render explicit retry error banner`);
    assert.match(src, /PaymentsSignInNotice/, `${relPath} must disclose unauthenticated state`);
    assert.match(src, /PaymentsRoleGuardBanner/, `${relPath} must enforce fail-closed role guard`);
    assert.match(src, /<section[\s\S]*?aria-labelledby=/, `${relPath} must expose WCAG section landmark`);
    if (/<button\b/.test(src)) {
      assert.match(src, /min-h-11/, `${relPath} interactive buttons must preserve >=44px touch targets`);
    }
    assert.match(src, /formatBigIntInrPaise/, `${relPath} must render BigInt paise INR`);
    assert.match(src, /ZeroFeeDbtInvariantStrip/, `${relPath} must disclose ₹0 worker fee & DBT-only rule`);
    assert.equal(/\b(?:MOCK|SAMPLE|FAKE)_[A-Z0-9_]+\b/.test(src), false, `${relPath} must have zero mock arrays`);
  }

  const allPaths = [...PAYMENTS_FILES.map((p) => path.join(ROOT, p)), SELF_PATH];
  for (const absPath of allPaths) {
    const rel = path.relative(ROOT, absPath);
    const src = fs.readFileSync(absPath, 'utf8');
    assert.equal(DARK_CLASS_RE.test(src), false, `${rel} must contain 0 dark utility classes`);
    assert.equal(FORBIDDEN_ROLE_RE.test(src), false, `${rel} must contain 0 reserved 5th-role tokens`);
    assert.equal(LEGACY_PILOT_PHRASE.test(src), false, `${rel} must contain 0 legacy pilot-city phrases`);
    assert.equal(WEAK_PRNG_RE.test(src), false, `${rel} must contain 0 weak PRNG calls`);
    assert.equal(SILENT_CATCH_RE.test(src), false, `${rel} must contain 0 silent catch callbacks`);
    assert.equal(STORAGE_RE.test(src), false, `${rel} must not use browser storage APIs`);
    assert.equal(WINDOW_OPEN_RE.test(src), false, `${rel} must not invoke external popup navigation`);
  }
});
