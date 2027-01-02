/**
 * AtithiOps V15.08 — Wave V4-09A-ISOLATED: Finance/GST/Tally & Worker DBT API & Migration Tests
 *
 * Offline unit + HTTP contract tests (run without live PG16):
 *   - Migration 035 static + double-apply idempotency + FORCE RLS + app_runtime SELECT/INSERT only + zero PII/wallet/zero-mask
 *   - Pure unit checks: CN & DN BigInt paise caps, papaparse formula escaping, Tally XML escaping,
 *     @cantoo/pdf-lib draft PDF magic bytes, NFKC/Indic PII/PAN/GSTIN/GPS rejection
 *   - Navigation 14-destination binding + UI Light Mode / i18n / zero-wallet / zero-storage static audit
 *   - HTTP 401/403/503 DB_UNAVAILABLE & DB_ROLE_UNSAFE guards across all roles
 *   - Period lifecycle (DRAFT -> RECONCILED -> PROPOSED -> CLOSED -> REOPENED), Maker!=Checker before MFA,
 *     5-min (<=300s) action-bound MFA step-up, DN cumulative cap (422 DN_CAP_EXCEEDED), advisory lock calls
 *   - BUYER/AGENCY/WORKER own-scope reads (BIGINT strings, Rs.0 fee, NO wallet), PDF/CSV/XML exports + SHA-256,
 *     503 PROVIDER_NOT_CONFIGURED, keyset pagination (default 25 / max 100 / 400 INVALID_CURSOR), 405 & 413 keep-alive
 *
 * Live PG16 tests (skipped when `DATABASE_URL` is unset):
 *   - Double-apply idempotency of `db/migration-slices/035_v4_09a_finance_gst_tally.sql` + FORCE RLS check
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  base32Decode,
  buildStepUpIntentDigest,
  createInMemoryAdminMfaService,
  generateTotpCode,
  resolveAdminMfaKeyMaterial,
} from './adminMfa';
import { buildNewCookieSession, SESSION_COOKIE_NAME } from './cookieSession';
import { createPgPool, withTenantTx, type QueryablePool } from './db';
import {
  FINANCE_CONTROL_STEP_UP_ACTION,
  FINANCE_CONTROL_STEP_UP_TTL_SEC,
  buildTallyCsvDocument,
  buildTallyXmlDocument,
  checkAdjustmentCap,
  clearFinanceControlsRestrictedDbRoleCacheForPool,
  formatPlainDecimalFromBigIntPaise,
  formatRupeesFromBigIntPaise,
  generateDraftGstPdfBytes,
  handleFinanceControlsRequest,
  sanitizeMaskedBankRef,
  toBigIntPaiseString,
  validateMaskedTaxRef,
  validateSafeFinanceText,
  type FinanceControlsApiContext,
} from './financeControlsApi';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  createProductApiContext,
  hashToken,
  signProductSessionToken,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import {
  V4_FINANCE_09A_DESTINATIONS,
  V4_FINANCE_09A_DESTINATION_IDS,
  listV4Finance09aByPanel,
} from '../src/navigation/v4Finance09aBindings';

const TEST_PRODUCT_SECRET = 'finance-controls-product-secret-0123456789abcdef';
const TEST_ADMIN_MFA_ENC_KEY = 'f'.repeat(64);
const MIGRATION_035_PATH = path.resolve(
  process.cwd(),
  'db',
  'migration-slices',
  '035_v4_09a_finance_gst_tally.sql'
);

const UI_PANEL_PATHS = [
  'src/components/AdminFinanceControlsPanel.tsx',
  'src/components/BuyerInvoiceControlsPanel.tsx',
  'src/components/AgencySettlementControlsPanel.tsx',
  'src/components/WorkerPayStatementsPanel.tsx',
] as const;

const TENANT_A = 'e1000000-0000-4000-8000-0000000000a1';
const TENANT_B = 'e1000000-0000-4000-8000-0000000000b2';

const ADMIN_A1 = 'e1000000-0000-4000-8000-000000000001';
const ADMIN_A2 = 'e1000000-0000-4000-8000-000000000002';
const BUYER_A1 = 'e1000000-0000-4000-8000-000000000003';
const AGENCY_A1 = 'e1000000-0000-4000-8000-000000000004';
const AGENCY_A2 = 'a2000000-0000-4000-8000-0000000000a2';

const WORKER_A1 = 'e1000000-0000-4000-8000-000000000005';

const INV_BUYER_1 = 'e2000000-0000-4000-8000-000000000011';
const INV_AGENCY_1 = 'e2000000-0000-4000-8000-000000000012';
const BOOKING_AGENCY_1 = 'e3000000-0000-4000-8000-000000000021';

function readMigration035Sql(): string {
  return fs.readFileSync(MIGRATION_035_PATH, 'utf8');
}

function extractCreateTableBlock(sql: string, tableName: string): string {
  const escaped = tableName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+atithi_product_v1\\.${escaped}\\s*\\(([\\s\\S]*?)\\n\\);`,
    'i'
  );
  const m = sql.match(re);
  assert.ok(m, `Could not find CREATE TABLE block for atithi_product_v1.${tableName}`);
  return m[1];
}

// ============================================================================
// 1. Static Migration 035 Verification (Idempotency, FORCE RLS, Zero PII)
// ============================================================================

test('[V4-09A-MIG-01] Migration 035 is double-apply idempotent and defines all 6 finance tables, constraints & transition triggers', () => {
  const sql = readMigration035Sql();
  assert.match(sql, /^[\s\S]*BEGIN;/);
  assert.match(sql, /COMMIT;\s*$/);
  assert.match(sql, /CREATE\s+SCHEMA\s+IF\s+NOT\s+EXISTS\s+atithi_product_v1/i);

  const tables = [
    'finance_control_proposals',
    'finance_period_events',
    'finance_reconciliation_lines',
    'finance_worker_pay_terms',
    'finance_tds_entries',
    'finance_export_artifacts',
  ] as const;

  for (const t of tables) {
    assert.match(sql, new RegExp(`CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+atithi_product_v1\\.${t}`, 'i'));
    const block = extractCreateTableBlock(sql, t);
    assert.match(block, /PRIMARY\s+KEY\s*\(\s*tenant_id\s*,\s*id\s*\)/i, `${t} must have composite (tenant_id, id) PK`);
  }

  assert.match(sql, /CREATE\s+UNIQUE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+uq_finance_control_proposals_open_period/i);
  assert.match(sql, /WHERE\s+resolution_state\s*=\s*'OPEN'\s+AND\s+proposal_kind\s+IN\s*\(\s*'PERIOD_CLOSE'\s*,\s*'PERIOD_REOPEN'\s*\)/i);
  assert.match(sql, /ON\s+DELETE\s+RESTRICT/i);
  assert.match(sql, /guard_finance_period_transition\s*\(\s*\)/i);
  assert.match(sql, /hashtextextended\(/i);
  assert.match(sql, /worker_fee_paise\s+BIGINT\s+NOT\s+NULL\s+DEFAULT\s+0\s+CHECK\s*\(\s*worker_fee_paise\s*=\s*0\s*\)/i);
  assert.match(sql, /settlement_channel\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+'DIRECT_BANK_DBT'\s+CHECK\s*\(\s*settlement_channel\s*=\s*'DIRECT_BANK_DBT'\s*\)/i);
  assert.match(
    sql,
    /FROM\s+pg_constraint\s+c[\s\S]*unified_approval_decisions[\s\S]*chk_unified_approval_decisions_kind[\s\S]*'FINANCE_CONTROL'/i
  );

  // P0-01, P0-02, P0-04, P0-05, P1-06 SQL hardening assertions
  const proposalBlock = extractCreateTableBlock(sql, 'finance_control_proposals');
  for (const col of [
    'quarter_code',
    'section_code',
    'subject_role',
    'subject_user_id',
    'tax_ref_masked',
    'tds_rate_bps',
    'tds_paise',
    'export_format',
  ]) {
    assert.match(proposalBlock, new RegExp(`\\b${col}\\b`, 'i'), `finance_control_proposals missing ${col}`);
  }
  assert.match(sql, /chk_finance_control_proposals_tds_complete/i);
  assert.match(sql, /chk_finance_control_proposals_export_format/i);
  assert.match(sql, /chk_finance_tds_entries_math/i);
  assert.match(sql, /chk_finance_export_artifacts_proposal_evidence/i);
  assert.match(sql, /uq_unified_approval_decisions_finance_control_target/i);
  assert.match(sql, /watermark_text\s*!~\*\s*'CA\[_ \]APPROVED'/i);
  assert.match(sql, /tax_ref_masked\s*!~\*\s*'\^\[A-Z\]\{5\}\[0-9\]\{4\}\[A-Z\]\$'/i);
});

test('[V4-09A-MIG-02] Migration 035 enforces FORCE RLS, require_tenant_id(), deny_row_mutation() incl. TRUNCATE, and app_runtime SELECT+INSERT only', () => {
  const sql = readMigration035Sql();

  assert.equal(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.deny_row_mutation/i.test(sql), false);
  assert.equal(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.require_tenant_id/i.test(sql), false);

  for (const table of [
    'finance_control_proposals',
    'finance_period_events',
    'finance_reconciliation_lines',
    'finance_worker_pay_terms',
    'finance_tds_entries',
    'finance_export_artifacts',
  ]) {
    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${table}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i')
    );
    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${table}\\s+FORCE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i')
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+POLICY\\s+tenant_isolation\\s+ON\\s+atithi_product_v1\\.${table}[\\s\\S]*?atithi_product_v1\\.require_tenant_id\\(\\)`,
        'i'
      )
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+TRIGGER\\s+trg_${table}_immutable\\s+BEFORE\\s+UPDATE\\s+OR\\s+DELETE\\s+ON\\s+atithi_product_v1\\.${table}\\s+FOR\\s+EACH\\s+ROW\\s+EXECUTE\\s+FUNCTION\\s+atithi_product_v1\\.deny_row_mutation\\(\\)`,
        'i'
      )
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+TRIGGER\\s+trg_${table}_no_truncate\\s+BEFORE\\s+TRUNCATE\\s+ON\\s+atithi_product_v1\\.${table}\\s+FOR\\s+EACH\\s+STATEMENT\\s+EXECUTE\\s+FUNCTION\\s+atithi_product_v1\\.deny_row_mutation\\(\\)`,
        'i'
      )
    );
  }

  assert.match(sql, /GRANT\s+SELECT,\s*INSERT\s+ON\s+TABLE[\s\S]*finance_control_proposals[\s\S]*finance_export_artifacts[\s\S]*TO\s+app_runtime/i);
  assert.match(sql, /REVOKE\s+UPDATE,\s*DELETE,\s*TRUNCATE\s+ON\s+TABLE[\s\S]*finance_control_proposals[\s\S]*finance_export_artifacts[\s\S]*FROM\s+app_runtime/i);

  // Per-statement SQL split check: no GRANT statement grants UPDATE/DELETE/TRUNCATE
  const statements = sql.split(';');
  for (const stmt of statements) {
    if (/^\s*GRANT\b/i.test(stmt)) {
      assert.equal(/\b(UPDATE|DELETE|TRUNCATE)\b/i.test(stmt), false, `Forbidden write grant found: ${stmt}`);
    }
  }
});

test('[V4-09A-MIG-03] Migration 035 underscore-aware PII/secret/wallet scan & zero placeholder mask audit across all V4-09A files', () => {
  const sql = readMigration035Sql();
  const forbiddenColumnRe =
    /(?:^|_)(phone|mobile|aadhaar|aadhar|pan|gps|latitude|longitude|lat|lng|body|message|msg|email|notes|reason_text|address|whatsapp|whatsapp_number|secret|token|password|api_key|webhook_secret|bank_account|ifsc|upi|vpa|raw_payload|raw_body|wallet|wallet_balance)(?:$|_)/i;

  for (const table of [
    'finance_control_proposals',
    'finance_period_events',
    'finance_reconciliation_lines',
    'finance_worker_pay_terms',
    'finance_tds_entries',
    'finance_export_artifacts',
  ]) {
    const block = extractCreateTableBlock(sql, table);
    const lines = block.split('\n').map((l) => l.trim());
    for (const line of lines) {
      const colMatch = line.match(
        /^([a-z][a-z0-9_]*)\s+(?:UUID|TEXT|INT|INTEGER|BIGINT|SMALLINT|BOOLEAN|TIMESTAMPTZ|DATE|JSONB|BYTEA)\b/i
      );
      if (!colMatch) continue;
      const colName = colMatch[1];
      assert.equal(
        forbiddenColumnRe.test(colName),
        false,
        `Forbidden PII/secret/wallet column '${colName}' detected in ${table}`
      );
    }
  }

  const forbiddenPlaceholder = '*'.repeat(4) + '0'.repeat(4);
  const filesToCheck = [
    MIGRATION_035_PATH,
    path.resolve(process.cwd(), 'server', 'financeControlsApi.ts'),
    path.resolve(process.cwd(), 'src', 'navigation', 'v4Finance09aBindings.ts'),
    ...UI_PANEL_PATHS.map((rel) => path.resolve(process.cwd(), rel)),
  ];
  for (const fp of filesToCheck) {
    const content = fs.readFileSync(fp, 'utf8');
    assert.equal(
      content.includes(forbiddenPlaceholder),
      false,
      `Forbidden placeholder mask found in ${path.relative(process.cwd(), fp)}`
    );
  }
});

// ============================================================================
// 2. Pure Unit Verification (CN/DN Caps, CSV/XML Escaping, PDF Bytes, PII Guard)
// ============================================================================

test('[V4-09A-UNIT-01] CN/DN BigInt caps, papaparse formula escape, Tally XML escape, @cantoo/pdf-lib magic bytes & PII sanitizer', async () => {
  // 1. CN & DN caps
  assert.deepEqual(
    checkAdjustmentCap({
      invoiceTotalPaise: 118000n,
      existingCnPaise: 50000n,
      existingDnPaise: 0n,
      kind: 'CN',
      requestedPaise: 68000n,
    }),
    { ok: true, nextCumulativePaise: '118000', remainingHeadroomPaise: '0' }
  );
  const cnFail = checkAdjustmentCap({
    invoiceTotalPaise: 118000n,
    existingCnPaise: 50000n,
    existingDnPaise: 0n,
    kind: 'CN',
    requestedPaise: 68001n,
  });
  assert.equal(cnFail.ok, false);
  if (!cnFail.ok) assert.equal(cnFail.code, 'CN_CAP_EXCEEDED');

  assert.equal(
    checkAdjustmentCap({
      invoiceTotalPaise: 118000n,
      existingCnPaise: 0n,
      existingDnPaise: 100000n,
      kind: 'DN',
      requestedPaise: 18000n,
    }).ok,
    true
  );
  const dnFail = checkAdjustmentCap({
    invoiceTotalPaise: 118000n,
    existingCnPaise: 0n,
    existingDnPaise: 100000n,
    kind: 'DN',
    requestedPaise: 18001n,
  });
  assert.equal(dnFail.ok, false);
  if (!dnFail.ok) assert.equal(dnFail.code, 'DN_CAP_EXCEEDED');

  // 2. papaparse formula-injection escape
  const csv = buildTallyCsvDocument([
    {
      InvoiceNumber: '=cmd|\'/C calc\'!A0',
      PartyRef: '+SUM(1,2)',
      Notes: '@SUM(A1:A2)',
      TaxablePaise: '-1+1',
    },
  ]);
  const dataLine = csv.split('\n')[1] ?? '';
  assert.equal(dataLine.startsWith("'=cmd") || dataLine.startsWith('"\'=cmd'), true, `Unexpected CSV escape: ${dataLine}`);
  assert.equal(csv.includes("'+SUM") || csv.includes('"\'+SUM'), true);
  assert.equal(csv.includes("'@SUM") || csv.includes('"\'@SUM'), true);
  assert.equal(csv.includes("'-1+1") || csv.includes('"\'-1+1'), true);

  // 3. Tally XML escaping
  const xml = buildTallyXmlDocument({
    fyCode: '26-27',
    periodMonth: '2026-12',
    watermarkText: 'DRAFT & <PENDING>',
    vouchers: [
      {
        voucherNumber: 'INV<1>',
        voucherDate: '20261229',
        partyRef: 'ORG-"HOTEL"',
        taxablePaise: '100000',
        gstPaise: '18000',
        totalPaise: '118000',
        sacCode: '998519',
        narration: "Shift </NARRATION><INJECT attr='x'/>",
      },
    ],
  });
  assert.equal(xml.includes('<INJECT'), false);
  assert.equal(xml.includes('&lt;/NARRATION&gt;&lt;INJECT'), true);
  assert.equal(xml.includes('DRAFT &amp; &lt;PENDING&gt;'), true);
  // P1-03: Tally <AMOUNT> tags must use plain numeric decimals (no Rs. prefix, no commas)
  assert.equal(xml.includes('<AMOUNT>-1180.00</AMOUNT>'), true, `Expected plain debit amount in XML:\n${xml}`);
  assert.equal(xml.includes('<AMOUNT>1000.00</AMOUNT>'), true, `Expected plain taxable amount in XML:\n${xml}`);
  assert.equal(xml.includes('<AMOUNT>180.00</AMOUNT>'), true, `Expected plain gst amount in XML:\n${xml}`);
  assert.equal(/<AMOUNT>[^<]*(?:Rs\.|,)[^<]*<\/AMOUNT>/.test(xml), false, 'Tally <AMOUNT> must not include Rs. or commas');
  assert.equal(formatPlainDecimalFromBigIntPaise(118000n), '1180.00');
  assert.equal(formatPlainDecimalFromBigIntPaise(-118000n), '-1180.00');

  // 4. @cantoo/pdf-lib draft PDF magic bytes
  const pdfBytes = await generateDraftGstPdfBytes({
    title: 'ADMIN GST Draft Schedule',
    fyCode: '26-27',
    periodMonth: '2026-12',
    watermarkText: 'DRAFT — PENDING CA / IRP SIGN-OFF',
    rows: [
      {
        invoiceNumber: 'ATI2627-00001',
        issueDate: '2026-12-20',
        sacCode: '998519',
        taxablePaise: '100000',
        gstPaise: '18000',
        totalPaise: '118000',
      },
    ],
  });
  assert.equal(Buffer.from(pdfBytes.slice(0, 5)).toString('ascii'), '%PDF-');
  assert.ok(pdfBytes.length > 500);

  // 5. PII & BigInt paise validation
  assert.equal(validateSafeFinanceText('Verified month close reconciliation').ok, true);
  assert.equal(validateSafeFinanceText('Call ౯౮౪౮౦౧౨౩౪౫ immediately').ok, false);
  assert.equal(validateSafeFinanceText('ID १२३४ ५६७८ ९०१२ verify').ok, false);
  assert.equal(validateSafeFinanceText('GPS 17.6868, 83.2185 hotel').ok, false);
  assert.equal(validateSafeFinanceText('bearer=secretvalue1234').ok, false);
  assert.equal(validateSafeFinanceText('ABCDE1234F').ok, false);
  assert.equal(validateSafeFinanceText('37ABCDE1234F1Z5').ok, false);

  const zeroMask = '*'.repeat(4) + '0'.repeat(4);
  assert.equal(validateMaskedTaxRef(zeroMask).ok, false);
  assert.equal(validateMaskedTaxRef('ABCDE1234F').ok, false);
  assert.equal(validateMaskedTaxRef('XXTAX4321').ok, true);
  assert.equal(sanitizeMaskedBankRef(zeroMask), null);
  assert.equal(sanitizeMaskedBankRef('XXXX4321'), 'XXXX4321');

  assert.equal(toBigIntPaiseString(125000), '125000');
  assert.equal(toBigIntPaiseString('900719925474099912'), '900719925474099912');
  assert.throws(() => toBigIntPaiseString('-10'));
  assert.equal(formatRupeesFromBigIntPaise(118000n), 'Rs. 1,180.00');
});

// ============================================================================
// 3. Navigation Binding + UI Light Mode / Zero-Wallet / i18n Static Audit
// ============================================================================

test('[V4-09A-NAV-01] Navigation bindings cover all 14 destinations across 4 panels with honest status flags', () => {
  const expectedIds = [
    'admin.finance.credit-notes',
    'admin.finance.tds-register',
    'admin.finance.month-close',
    'buyer.invoices.fy-schedule',
    'buyer.invoices.gst-downloads',
    'buyer.invoices.credit-notes',
    'agency.settlements.invoices',
    'agency.settlements.holds',
    'agency.settlements.tds',
    'agency.settlements.exports',
    'worker.earnings.statements',
    'worker.earnings.overtime',
    'worker.earnings.zero-fee',
    'worker.earnings.history',
  ];

  assert.equal(V4_FINANCE_09A_DESTINATIONS.length, 14);
  assert.deepEqual([...V4_FINANCE_09A_DESTINATION_IDS].sort(), [...expectedIds].sort());
  assert.equal(listV4Finance09aByPanel('AdminFinanceControlsPanel').length, 3);
  assert.equal(listV4Finance09aByPanel('BuyerInvoiceControlsPanel').length, 3);
  assert.equal(listV4Finance09aByPanel('AgencySettlementControlsPanel').length, 4);
  assert.equal(listV4Finance09aByPanel('WorkerPayStatementsPanel').length, 4);

  for (const entry of V4_FINANCE_09A_DESTINATIONS) {
    assert.equal(entry.capabilityStatus, 'API_READY');
    assert.equal(entry.deliveryStatus, 'INTEGRATION_PENDING');
    assert.equal(entry.verificationStatus, 'UNVERIFIED');
  }
});

test('[V4-09A-UI-01] All 4 TSX panels pass Light Mode, EN/TE/HI i18n, zero-storage, min-h-11 & zero-wallet gates', () => {
  for (const rel of UI_PANEL_PATHS) {
    const abs = path.resolve(process.cwd(), rel);
    const src = fs.readFileSync(abs, 'utf8');

    // Light Mode semantic tokens & touch targets
    assert.match(src, /var\(--ao-/, `${rel} must use --ao-* tokens`);
    assert.match(src, /min-h-11/, `${rel} must include min-h-11 touch targets`);

    // EN / TE / HI localization blocks
    assert.match(src, /\ben:\s*\{/, `${rel} missing EN copy`);
    assert.match(src, /\bte:\s*\{/, `${rel} missing TE copy`);
    assert.match(src, /\bhi:\s*\{/, `${rel} missing HI copy`);

    // Banned raw hex colors / dark classes / legacy utilities
    assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(src), false, `${rel} contains raw hex color`);
    assert.equal(/\bdark:/.test(src), false, `${rel} contains dark: variant`);
    assert.equal(/\bbg-white\b/.test(src), false, `${rel} contains bg-white`);
    assert.equal(/\btext-(?:slate|gray|zinc|neutral)-\d+/.test(src), false, `${rel} contains banned gray text utility`);

    // Zero browser web storage APIs
    assert.equal(/\b(?:localStorage|sessionStorage|indexedDB)\b/.test(src), false, `${rel} references web storage`);
  }

  // Worker panel must not expose wallet top-up/withdraw/balance UI affordances
  const workerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/WorkerPayStatementsPanel.tsx'),
    'utf8'
  );
  assert.equal(/\bwallet\s*(?:balance|top[- ]?up|withdraw|credit)\b/i.test(workerSrc), false);
});

// ============================================================================
// 4. Offline Mock PG16 Pool & HTTP Test Harness
// ============================================================================

interface MockPeriodEvent {
  id: string;
  tenant_id: string;
  fy_code: string;
  period_month: string;
  from_state: string | null;
  to_state: string;
  proposal_id: string | null;
  maker_user_id: string | null;
  actor_user_id: string;
  mfa_grant_id: string | null;
  reconciliation_sha256: string;
  reason: string;
  idempotency_key: string;
  created_at: string;
}

interface MockProposal {
  id: string;
  tenant_id: string;
  proposal_kind: string;
  resolution_state: string;
  fy_code: string;
  period_month: string;
  invoice_id: string | null;
  adjustment_kind: string | null;
  amount_paise: string | null;
  taxable_paise: string | null;
  gst_paise: string | null;
  worker_fee_paise: string;
  quarter_code: string | null;
  section_code: string | null;
  subject_role: string | null;
  subject_user_id: string | null;
  tax_ref_masked: string | null;
  tds_rate_bps: number | null;
  tds_paise: string | null;
  export_format: string | null;
  maker_user_id: string;
  reason: string;
  payload_sha256: string;
  idempotency_key: string;
  created_at: string;
}

interface MockReconLine {
  id: string;
  tenant_id: string;
  fy_code: string;
  period_month: string;
  period_event_id: string | null;
  invoice_id: string | null;
  booking_id: string | null;
  line_kind: string;
  expected_paise: string;
  recorded_paise: string;
  variance_paise: string;
  match_status: string;
  recorded_by_user_id: string;
  line_sha256: string;
  created_at: string;
}

interface MockTdsEntry {
  id: string;
  tenant_id: string;
  fy_code: string;
  period_month: string;
  quarter_code: string;
  section_code: string;
  subject_role: string;
  subject_user_id: string;
  tax_ref_masked: string;
  gross_paise: string;
  tds_rate_bps: number;
  tds_paise: string;
  net_after_tds_paise: string;
  challan_status: string;
  created_at: string;
}

interface MockInvoice {
  id: string;
  tenant_id: string;
  booking_id: string | null;
  org_user_id: string;
  fy_code: string;
  invoice_number: string;
  taxable_paise: string;
  gst_paise: string;
  total_paise: string;
  sac_code: string;
  issue_date: string;
  created_at: string;
}

interface MockAdjustmentNote {
  id: string;
  tenant_id: string;
  invoice_id: string;
  note_kind: 'CN' | 'DN';
  fy_code: string;
  note_number: string;
  amount_paise: string;
  reason: string;
  issue_date: string;
  created_at: string;
}

interface MockExportArtifact {
  id: string;
  tenant_id: string;
  fy_code: string;
  period_month: string;
  export_format: string;
  scope_role: string;
  scope_user_id: string | null;
  row_count: number;
  total_taxable_paise: string;
  total_gst_paise: string;
  artifact_sha256: string;
  watermark_text: string;
  created_at: string;
}

interface MockWorkerPayTerm {
  id: string;
  tenant_id: string;
  worker_id: string;
  booking_id: string | null;
  payout_tracker_id: string | null;
  fy_code: string;
  period_month: string;
  base_pay_paise: string;
  overtime_paise: string;
  bonus_paise: string;
  worker_fee_paise: string;
  gross_payable_paise: string;
  net_dbt_paise: string;
  settlement_channel: string;
  approved_overtime_minutes: number;
  bank_ref_masked: string | null;
  created_at: string;
}

function createMockFinancePool() {
  const role = { rolsuper: false, rolbypassrls: false };
  let failQueries = false;
  let currentTenantId = TENANT_A;

  const advisoryLocks: string[] = [];
  const periods: MockPeriodEvent[] = [];
  const proposals: MockProposal[] = [];
  // [CPO #008 P1] bookings are LEFT JOINed by the holds query; the fake pool needs the same
  // agency_tenant_id fact the join supplies. BOOKING_AGENCY_1 is owned by TENANT_A's agency.
  const bookingAgencyTenants = new Map<string, string | null>([
    [BOOKING_AGENCY_1, TENANT_A],
    ['e1000000-0000-4000-8000-0000000000fe', null], // another agency's booking in the same tenant
  ]);
  const reconLines: MockReconLine[] = [
    {
      id: 'e4000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      fy_code: '26-27',
      period_month: '2026-11',
      period_event_id: null,
      invoice_id: INV_AGENCY_1,
      booking_id: BOOKING_AGENCY_1,
      line_kind: 'VARIANCE',
      expected_paise: '500000',
      recorded_paise: '495000',
      variance_paise: '-5000',
      match_status: 'VARIANCE_OPEN',
      recorded_by_user_id: AGENCY_A1,
      line_sha256: 'a'.repeat(64),
      created_at: '2026-12-28T05:00:00.000000Z',
    },
    {
      id: 'e4000000-0000-4000-8000-0000000000a2',
      tenant_id: TENANT_A,
      fy_code: '26-27',
      period_month: '2026-11',
      period_event_id: null,
      invoice_id: INV_AGENCY_1,
      booking_id: BOOKING_AGENCY_1,
      line_kind: 'VARIANCE',
      expected_paise: '200000',
      recorded_paise: '199000',
      variance_paise: '-1000',
      match_status: 'VARIANCE_OPEN',
      recorded_by_user_id: AGENCY_A2,
      line_sha256: 'b'.repeat(64),
      created_at: '2026-12-27T05:00:00.000000Z',
    },
    {
      id: 'e4000000-0000-4000-8000-0000000000a3',
      tenant_id: TENANT_A,
      fy_code: '26-27',
      period_month: '2026-11',
      period_event_id: null,
      invoice_id: null,
      booking_id: 'e1000000-0000-4000-8000-0000000000fe',
      line_kind: 'ADJUSTMENT_NET',
      expected_paise: '90000',
      recorded_paise: '90000',
      variance_paise: '0',
      match_status: 'MATCHED',
      recorded_by_user_id: AGENCY_A2,
      line_sha256: 'c'.repeat(64),
      created_at: '2026-12-26T05:00:00.000000Z',
    },
  ];
  const tdsEntries: MockTdsEntry[] = [
    {
      id: 'e5000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      fy_code: '26-27',
      period_month: '2026-11',
      quarter_code: 'Q3',
      section_code: '194C',
      subject_role: 'AGENCY',
      subject_user_id: AGENCY_A1,
      tax_ref_masked: 'XXTAX4321',
      gross_paise: '250000',
      tds_rate_bps: 200,
      tds_paise: '5000',
      net_after_tds_paise: '245000',
      challan_status: 'ACCRUED',
      created_at: '2026-12-28T05:10:00.000000Z',
    },
  ];
  const invoices: MockInvoice[] = [
    {
      id: INV_BUYER_1,
      tenant_id: TENANT_A,
      booking_id: null,
      org_user_id: BUYER_A1,
      fy_code: '26-27',
      invoice_number: 'ATI2627-00001',
      taxable_paise: '100000',
      gst_paise: '18000',
      total_paise: '118000',
      sac_code: '998519',
      issue_date: '2026-12-15',
      created_at: '2026-12-15T10:00:00.000000Z',
    },
    {
      id: INV_AGENCY_1,
      tenant_id: TENANT_A,
      booking_id: BOOKING_AGENCY_1,
      org_user_id: AGENCY_A1,
      fy_code: '26-27',
      invoice_number: 'ATI2627-00002',
      taxable_paise: '200000',
      gst_paise: '36000',
      total_paise: '236000',
      sac_code: '998519',
      issue_date: '2026-12-16',
      created_at: '2026-12-16T10:00:00.000000Z',
    },
  ];
  const adjustmentNotes: MockAdjustmentNote[] = [];
  const exportArtifacts: MockExportArtifact[] = [];
  const unifiedDecisions: Array<{
    id: string;
    tenant_id: string;
    kind: string;
    target_id: string;
    decision: string;
    mfa_grant_id: string | null;
    created_at: string;
  }> = [];
  const userRoles = new Map<string, string>([
    [`${TENANT_A}:${ADMIN_A1}`, 'ADMIN'],
    [`${TENANT_A}:${ADMIN_A2}`, 'ADMIN'],
    [`${TENANT_A}:${BUYER_A1}`, 'BUYER'],
    [`${TENANT_A}:${AGENCY_A1}`, 'AGENCY'],
    [`${TENANT_A}:${WORKER_A1}`, 'WORKER'],
  ]);
  const activeLockOwners = new Map<string, { txId: string; waiters: Array<() => void> }>();
  let nextTxSeq = 0;

  async function acquireAdvisoryLock(txId: string, lockKey: string, heldLocks: Set<string>): Promise<void> {
    advisoryLocks.push(lockKey);
    if (heldLocks.has(lockKey)) return;
    while (true) {
      const existing = activeLockOwners.get(lockKey);
      if (!existing) {
        activeLockOwners.set(lockKey, { txId, waiters: [] });
        heldLocks.add(lockKey);
        return;
      }
      await new Promise<void>((resolve) => {
        existing.waiters.push(resolve);
      });
    }
  }

  function releaseAllLocks(txId: string, heldLocks: Set<string>): void {
    for (const key of heldLocks) {
      const owner = activeLockOwners.get(key);
      if (owner && owner.txId === txId) {
        activeLockOwners.delete(key);
        for (const wake of owner.waiters) wake();
      }
    }
    heldLocks.clear();
  }
  const workerPayTerms: MockWorkerPayTerm[] = [
    {
      id: 'e6000000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      worker_id: WORKER_A1,
      booking_id: null,
      payout_tracker_id: null,
      fy_code: '26-27',
      period_month: '2026-12',
      base_pay_paise: '120000',
      overtime_paise: '15000',
      bonus_paise: '0',
      worker_fee_paise: '0',
      gross_payable_paise: '135000',
      net_dbt_paise: '135000',
      settlement_channel: 'DIRECT_BANK_DBT',
      approved_overtime_minutes: 45,
      bank_ref_masked: 'XXXX4321',
      created_at: '2026-12-28T06:00:00.000000Z',
    },
  ];
  const serialCounters = new Map<string, number>();

  let seq = 0;
  function nextTs(): string {
    seq += 1;
    const ms = Date.parse('2026-12-29T07:00:00.000Z') + seq * 1000;
    return new Date(ms).toISOString().replace('Z', '000Z');
  }

  function applyTupleCursor<T extends { id: string }>(
    rows: T[],
    getTs: (r: T) => string,
    sql: string,
    params: unknown[],
    limit: number
  ): T[] {
    let list = [...rows].sort((a, b) => {
      const cmp = getTs(b).localeCompare(getTs(a));
      return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
    });
    const m = /\([^)]+\)\s*([<>])\s*\(\$(\d+)::timestamptz,\s*\$(\d+)::uuid\)/.exec(sql);
    if (m) {
      const op = m[1];
      const vTs = String(params[Number(m[2]) - 1]);
      const vId = String(params[Number(m[3]) - 1]).toLowerCase();
      list = list.filter((r) => {
        const ts = getTs(r);
        const id = r.id.toLowerCase();
        return op === '<' ? ts < vTs || (ts === vTs && id < vId) : ts > vTs || (ts === vTs && id > vId);
      });
    }
    return list.slice(0, limit);
  }

  async function runQuery(
    sql: string,
    params: unknown[] = [],
    txState: { txId: string; heldLocks: Set<string> } = { txId: 'pool', heldLocks: new Set() }
  ): Promise<{ rows: Record<string, unknown>[]; rowCount: number }> {
    if (failQueries) {
      throw new Error('MOCK_DB_DOWN');
    }
    const q = sql.trim();

    if (/^(BEGIN|SET LOCAL)/i.test(q)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^(COMMIT|ROLLBACK)/i.test(q)) {
      releaseAllLocks(txState.txId, txState.heldLocks);
      return { rows: [], rowCount: 0 };
    }
    if (/SELECT\s+set_config\s*\(\s*'app\.tenant_id'/i.test(q)) {
      currentTenantId = String(params[0]).toLowerCase();
      return { rows: [], rowCount: 0 };
    }
    if (/FROM pg_roles/i.test(q)) {
      return { rows: [{ rolsuper: role.rolsuper, rolbypassrls: role.rolbypassrls }], rowCount: 1 };
    }
    if (/pg_advisory_xact_lock\s*\(\s*hashtextextended/i.test(q)) {
      await acquireAdvisoryLock(txState.txId, String(params[0]), txState.heldLocks);
      return { rows: [{ pg_advisory_xact_lock: '' }], rowCount: 1 };
    }

    // Period transition queries
    if (/SELECT\s+to_state\s+FROM\s+atithi_product_v1\.finance_period_events/i.test(q)) {
      const tId = String(params[0]).toLowerCase();
      const pm = String(params[1]);
      const latest = periods
        .filter((p) => p.tenant_id === tId && p.period_month === pm)
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))[0];
      return { rows: latest ? [{ to_state: latest.to_state }] : [], rowCount: latest ? 1 : 0 };
    }

    if (/INSERT INTO atithi_product_v1\.finance_period_events/i.test(q)) {
      const row: MockPeriodEvent = q.includes("'RECONCILED', 'PROPOSED'")
        ? {
            id: crypto.randomUUID(),
            tenant_id: String(params[0]).toLowerCase(),
            fy_code: String(params[1]),
            period_month: String(params[2]),
            from_state: 'RECONCILED',
            to_state: 'PROPOSED',
            proposal_id: String(params[3]).toLowerCase(),
            maker_user_id: null,
            actor_user_id: String(params[4]).toLowerCase(),
            mfa_grant_id: null,
            reconciliation_sha256: String(params[5]),
            reason: String(params[6]),
            idempotency_key: String(params[7]),
            created_at: nextTs(),
          }
        : q.includes('$4, $5') && q.includes('$6::uuid, $7::uuid')
          ? {
              // decide: CLOSED / REOPENED
              id: crypto.randomUUID(),
              tenant_id: String(params[0]).toLowerCase(),
              fy_code: String(params[1]),
              period_month: String(params[2]),
              from_state: String(params[3]),
              to_state: String(params[4]),
              proposal_id: String(params[5]).toLowerCase(),
              maker_user_id: String(params[6]).toLowerCase(),
              actor_user_id: String(params[7]).toLowerCase(),
              mfa_grant_id: String(params[8]),
              reconciliation_sha256: String(params[9]),
              reason: String(params[10]),
              idempotency_key: String(params[11]),
              created_at: nextTs(),
            }
          : {
              // advance: DRAFT / RECONCILED / PROPOSED
              id: crypto.randomUUID(),
              tenant_id: String(params[0]).toLowerCase(),
              fy_code: String(params[1]),
              period_month: String(params[2]),
              from_state: params[3] ? String(params[3]) : null,
              to_state: String(params[4]),
              proposal_id: null,
              maker_user_id: null,
              actor_user_id: String(params[5]).toLowerCase(),
              mfa_grant_id: null,
              reconciliation_sha256: String(params[6]),
              reason: String(params[7]),
              idempotency_key: String(params[8]),
              created_at: nextTs(),
            };
      periods.push(row);
      return { rows: [row as unknown as Record<string, unknown>], rowCount: 1 };
    }

    if (/INSERT INTO atithi_product_v1\.finance_reconciliation_lines/i.test(q)) {
      const row: MockReconLine = {
        id: crypto.randomUUID(),
        tenant_id: String(params[0]).toLowerCase(),
        fy_code: String(params[1]),
        period_month: String(params[2]),
        period_event_id: String(params[3]).toLowerCase(),
        invoice_id: params[4] ? String(params[4]).toLowerCase() : null,
        booking_id: params[5] ? String(params[5]).toLowerCase() : null,
        line_kind: String(params[6]),
        expected_paise: String(params[7]),
        recorded_paise: String(params[8]),
        variance_paise: String(params[9]),
        match_status: String(params[10]),
        recorded_by_user_id: String(params[11]).toLowerCase(),
        line_sha256: String(params[12]),
        created_at: nextTs(),
      };
      reconLines.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }

    // Users lookup for TDS subjectRole validation
    if (/SELECT role FROM atithi_product_v1\.users WHERE tenant_id = \$1::uuid AND id = \$2::uuid/i.test(q)) {
      const key = `${String(params[0]).toLowerCase()}:${String(params[1]).toLowerCase()}`;
      const r = userRoles.get(key);
      return { rows: r ? [{ role: r }] : [], rowCount: r ? 1 : 0 };
    }

    // Export sign-off evidence lookup (finance_control_proposals JOIN unified_approval_decisions)
    if (/FROM atithi_product_v1\.finance_control_proposals p[\s\S]*JOIN atithi_product_v1\.unified_approval_decisions uad/i.test(q)) {
      const tId = String(params[0]).toLowerCase();
      const propId = String(params[1]).toLowerCase();
      const p = proposals.find((x) => x.tenant_id === tId && x.id === propId);
      const u = unifiedDecisions.find(
        (d) => d.tenant_id === tId && d.kind === 'FINANCE_CONTROL' && d.target_id === propId
      );
      if (!p || !u) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            id: p.id,
            proposal_kind: p.proposal_kind,
            fy_code: p.fy_code,
            period_month: p.period_month,
            export_format: p.export_format,
            maker_user_id: p.maker_user_id,
            decision: u.decision,
            mfa_grant_id: u.mfa_grant_id,
          },
        ],
        rowCount: 1,
      };
    }

    // Proposals CRUD
    if (/FROM atithi_product_v1\.finance_control_proposals\s+WHERE tenant_id = \$1::uuid AND id = \$2::uuid/i.test(q)) {
      const tId = String(params[0]).toLowerCase();
      const id = String(params[1]).toLowerCase();
      const found = proposals.filter((p) => p.tenant_id === tId && p.id === id);
      return { rows: found as unknown as Record<string, unknown>[], rowCount: found.length };
    }
    if (/INSERT INTO atithi_product_v1\.finance_control_proposals/i.test(q)) {
      const row: MockProposal = {
        id: crypto.randomUUID(),
        tenant_id: String(params[0]).toLowerCase(),
        proposal_kind: String(params[1]),
        resolution_state: 'OPEN',
        fy_code: String(params[2]),
        period_month: String(params[3]),
        invoice_id: params[4] ? String(params[4]).toLowerCase() : null,
        adjustment_kind: params[5] ? String(params[5]) : null,
        amount_paise: params[6] !== null && params[6] !== undefined ? String(params[6]) : null,
        taxable_paise: params[7] !== null && params[7] !== undefined ? String(params[7]) : null,
        gst_paise: params[8] !== null && params[8] !== undefined ? String(params[8]) : null,
        worker_fee_paise: '0',
        quarter_code: params[9] ? String(params[9]) : null,
        section_code: params[10] ? String(params[10]) : null,
        subject_role: params[11] ? String(params[11]) : null,
        subject_user_id: params[12] ? String(params[12]).toLowerCase() : null,
        tax_ref_masked: params[13] ? String(params[13]) : null,
        tds_rate_bps: params[14] !== null && params[14] !== undefined ? Number(params[14]) : null,
        tds_paise: params[15] !== null && params[15] !== undefined ? String(params[15]) : null,
        export_format: params[16] ? String(params[16]) : null,
        maker_user_id: String(params[17]).toLowerCase(),
        reason: String(params[18]),
        payload_sha256: String(params[19]),
        idempotency_key: String(params[20]),
        created_at: nextTs(),
      };
      proposals.push(row);
      return { rows: [row as unknown as Record<string, unknown>], rowCount: 1 };
    }

    // Decisions
    if (/SELECT id FROM atithi_product_v1\.unified_approval_decisions/i.test(q)) {
      const tId = String(params[0]).toLowerCase();
      const targetId = String(params[1]).toLowerCase();
      // Async micro-yield to allow concurrent callers to race if locking were absent
      await new Promise((r) => setTimeout(r, 5));
      const found = unifiedDecisions.filter(
        (d) => d.tenant_id === tId && d.kind === 'FINANCE_CONTROL' && d.target_id === targetId
      );
      return { rows: found.map((f) => ({ id: f.id })), rowCount: found.length };
    }
    if (/INSERT INTO atithi_product_v1\.unified_approval_decisions/i.test(q)) {
      const tId = String(params[0]).toLowerCase();
      const targetId = String(params[1]).toLowerCase();
      if (unifiedDecisions.some((d) => d.tenant_id === tId && d.kind === 'FINANCE_CONTROL' && d.target_id === targetId)) {
        const dupErr = Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' });
        throw dupErr;
      }
      const row = {
        id: crypto.randomUUID(),
        tenant_id: tId,
        kind: 'FINANCE_CONTROL',
        target_id: targetId,
        decision: String(params[4]),
        mfa_grant_id: params[6] ? String(params[6]) : null,
        created_at: nextTs(),
      };
      unifiedDecisions.push(row);
      return { rows: [{ id: row.id, created_at: row.created_at }], rowCount: 1 };
    }

    // Invoices & Adjustment Notes
    if (/SELECT total_paise::text FROM atithi_product_v1\.gst_invoices WHERE tenant_id = \$1::uuid AND id = \$2::uuid/i.test(q)) {
      const tId = String(params[0]).toLowerCase();
      const invId = String(params[1]).toLowerCase();
      const found = invoices.filter((i) => i.tenant_id === tId && i.id === invId);
      return { rows: found.map((i) => ({ total_paise: i.total_paise })), rowCount: found.length };
    }
    if (/COALESCE\(SUM\(CASE WHEN note_kind = 'CN'/i.test(q)) {
      const tId = String(params[0]).toLowerCase();
      const invId = String(params[1]).toLowerCase();
      const scoped = adjustmentNotes.filter((n) => n.tenant_id === tId && n.invoice_id === invId);
      const cnSum = scoped.filter((n) => n.note_kind === 'CN').reduce((a, n) => a + BigInt(n.amount_paise), 0n);
      const dnSum = scoped.filter((n) => n.note_kind === 'DN').reduce((a, n) => a + BigInt(n.amount_paise), 0n);
      return { rows: [{ cn_sum: cnSum.toString(10), dn_sum: dnSum.toString(10) }], rowCount: 1 };
    }
    if (/INSERT INTO atithi_product_v1\.gst_serial_counters/i.test(q)) {
      const key = `${String(params[0]).toLowerCase()}:${String(params[1])}:${String(params[2])}`;
      const next = (serialCounters.get(key) ?? 0) + 1;
      serialCounters.set(key, next);
      return { rows: [{ last_seq: next }], rowCount: 1 };
    }
    if (/INSERT INTO atithi_product_v1\.gst_adjustment_notes/i.test(q)) {
      const row: MockAdjustmentNote = {
        id: crypto.randomUUID(),
        tenant_id: String(params[0]).toLowerCase(),
        invoice_id: String(params[1]).toLowerCase(),
        note_kind: String(params[2]) as 'CN' | 'DN',
        fy_code: String(params[3]),
        note_number: String(params[4]),
        amount_paise: String(params[5]),
        reason: String(params[6]),
        issue_date: '2026-12-29',
        created_at: nextTs(),
      };
      adjustmentNotes.push(row);
      return { rows: [{ id: row.id, note_number: row.note_number }], rowCount: 1 };
    }

    // TDS & Exports
    if (/INSERT INTO atithi_product_v1\.finance_tds_entries/i.test(q)) {
      const row: MockTdsEntry = {
        id: crypto.randomUUID(),
        tenant_id: String(params[0]).toLowerCase(),
        fy_code: String(params[1]),
        period_month: String(params[2]),
        quarter_code: String(params[3]),
        section_code: String(params[4]),
        subject_role: String(params[5]),
        subject_user_id: String(params[6]).toLowerCase(),
        tax_ref_masked: String(params[7]),
        gross_paise: String(params[8]),
        tds_rate_bps: Number(params[9]),
        tds_paise: String(params[10]),
        net_after_tds_paise: String(params[11]),
        challan_status: 'ACCRUED',
        created_at: nextTs(),
      };
      tdsEntries.push(row);
      return {
        rows: [
          {
            id: row.id,
            quarter_code: row.quarter_code,
            section_code: row.section_code,
            subject_role: row.subject_role,
            subject_user_id: row.subject_user_id,
            tax_ref_masked: row.tax_ref_masked,
            gross_paise: row.gross_paise,
            tds_rate_bps: row.tds_rate_bps,
            tds_paise: row.tds_paise,
            net_after_tds_paise: row.net_after_tds_paise,
          },
        ],
        rowCount: 1,
      };
    }
    if (/INSERT INTO atithi_product_v1\.finance_export_artifacts/i.test(q)) {
      const isSignoff = q.includes("'ADMIN', NULL,") && q.includes('RETURNING id, export_format');
      const row: MockExportArtifact = isSignoff
        ? {
            id: crypto.randomUUID(),
            tenant_id: String(params[0]).toLowerCase(),
            fy_code: String(params[1]),
            period_month: String(params[2]),
            export_format: String(params[3]),
            scope_role: 'ADMIN',
            scope_user_id: null,
            row_count: 0,
            total_taxable_paise: String(params[4]),
            total_gst_paise: String(params[5]),
            artifact_sha256: String(params[6]),
            watermark_text: String(params[11]),
            created_at: nextTs(),
          }
        : {
            id: crypto.randomUUID(),
            tenant_id: String(params[0]).toLowerCase(),
            fy_code: String(params[1]),
            period_month: String(params[2]),
            export_format: String(params[3]),
            scope_role: String(params[4]),
            scope_user_id: params[5] ? String(params[5]).toLowerCase() : null,
            row_count: Number(params[6]),
            total_taxable_paise: String(params[7]),
            total_gst_paise: String(params[8]),
            artifact_sha256: String(params[9]),
            watermark_text: String(params[14]),
            created_at: nextTs(),
          };
      exportArtifacts.push(row);
      return {
        rows: [
          {
            id: row.id,
            export_format: row.export_format,
            watermark_text: row.watermark_text,
            artifact_sha256: row.artifact_sha256,
            created_at: row.created_at,
          },
        ],
        rowCount: 1,
      };
    }

    // Export TDS_CSV register query
    if (/FROM atithi_product_v1\.finance_tds_entries\s+WHERE fy_code = \$1 AND period_month = \$2/i.test(q)) {
      const fy = String(params[0]);
      const pm = String(params[1]);
      const rows = tdsEntries
        .filter((t) => t.tenant_id === currentTenantId && t.fy_code === fy && t.period_month === pm)
        .map((t) => ({ ...t }));
      return { rows, rowCount: rows.length };
    }

    // Export invoice query
    if (/SELECT gi\.invoice_number, gi\.issue_date::text[\s\S]*FROM atithi_product_v1\.gst_invoices gi/i.test(q)) {
      const isOwner = q.includes('gi.org_user_id = $1::uuid');
      const ownerId = isOwner ? String(params[0]).toLowerCase() : null;
      const fy = String(params[params.length - 1]);
      const rows = invoices
        .filter((i) => i.tenant_id === currentTenantId && i.fy_code === fy && (!ownerId || i.org_user_id === ownerId))
        .map((i) => ({ ...i }));
      return { rows, rowCount: rows.length };
    }

    // Keyset list / overview queries
    if (/FROM atithi_product_v1\.finance_control_proposals/i.test(q)) {
      const limitMatch = /LIMIT\s+(\d+)/i.exec(q);
      const limit = limitMatch ? Number(limitMatch[1]) : Number(params[params.length - 1]);
      const sliced = applyTupleCursor(
        proposals.filter((p) => p.tenant_id === currentTenantId),
        (r) => r.created_at,
        q,
        params,
        limit
      );
      return {
        rows: sliced.map((r) => ({ ...r, created_at_cursor: r.created_at })),
        rowCount: sliced.length,
      };
    }
    if (/FROM atithi_product_v1\.finance_period_events/i.test(q)) {
      const limitMatch = /LIMIT\s+(\d+)/i.exec(q);
      const limit = limitMatch ? Number(limitMatch[1]) : Number(params[params.length - 1]);
      const sliced = applyTupleCursor(
        periods.filter((p) => p.tenant_id === currentTenantId),
        (r) => r.created_at,
        q,
        params,
        limit
      );
      return {
        rows: sliced.map((r) => ({ ...r, created_at_cursor: r.created_at })),
        rowCount: sliced.length,
      };
    }
    if (/FROM atithi_product_v1\.finance_reconciliation_lines/i.test(q)) {
      const limitMatch = /LIMIT\s+(\d+)/i.exec(q);
      const limit = limitMatch ? Number(limitMatch[1]) : Number(params[params.length - 1]);
      // [CPO #008 P1] The fake pool used to recognise the AGENCY shape by the literal
      // `b.agency_tenant_id = $1::uuid` and then filter on recorded_by alone - i.e. it encoded the very
      // type confusion the production query had, so it could never observe that the agency-ownership arm
      // was dead. It now mirrors the fixed predicate exactly: actor match (params[0] = user id) OR the
      // line's booking belongs to the actor's tenant (params[1] = tenant id).
      const isAgency = q.includes('b.agency_tenant_id = $2::uuid');
      const actorId = isAgency ? String(params[0]).toLowerCase() : null;
      const actorTenantId = isAgency ? String(params[1]).toLowerCase() : null;
      if (isAgency) assert.ok(actorTenantId, 'agency holds query must bind the actor tenant at $2');
      const scoped = reconLines.filter((r) => {
        if (r.tenant_id !== currentTenantId) return false;
        if (!actorId) return true;
        const bookingAgencyTenant = bookingAgencyTenants.get(String(r.booking_id)) ?? null;
        return r.recorded_by_user_id === actorId || bookingAgencyTenant === actorTenantId;
      });
      const sliced = applyTupleCursor(scoped, (r) => r.created_at, q, params, limit);
      return {
        rows: sliced.map((r) => ({ ...r, created_at_cursor: r.created_at })),
        rowCount: sliced.length,
      };
    }
    if (/FROM atithi_product_v1\.finance_tds_entries/i.test(q)) {
      const limitMatch = /LIMIT\s+(\d+)/i.exec(q);
      const limit = limitMatch ? Number(limitMatch[1]) : Number(params[params.length - 1]);
      const isSubject = q.includes('subject_user_id = $1::uuid');
      const subjectId = isSubject ? String(params[0]).toLowerCase() : null;
      const scoped = tdsEntries.filter(
        (r) => r.tenant_id === currentTenantId && (!subjectId || r.subject_user_id === subjectId)
      );
      const sliced = applyTupleCursor(scoped, (r) => r.created_at, q, params, limit);
      return {
        rows: sliced.map((r) => ({ ...r, created_at_cursor: r.created_at })),
        rowCount: sliced.length,
      };
    }
    if (/FROM atithi_product_v1\.gst_adjustment_notes gan/i.test(q)) {
      const limitMatch = /LIMIT\s+(\d+)/i.exec(q);
      const limit = limitMatch ? Number(limitMatch[1]) : Number(params[params.length - 1]);
      const isOwner = q.includes('gi.org_user_id = $1::uuid');
      const ownerId = isOwner ? String(params[0]).toLowerCase() : null;
      const invById = new Map(invoices.map((i) => [i.id, i]));
      const joined = adjustmentNotes
        .filter((n) => {
          if (n.tenant_id !== currentTenantId) return false;
          const inv = invById.get(n.invoice_id);
          return !ownerId || inv?.org_user_id === ownerId;
        })
        .map((n) => {
          const inv = invById.get(n.invoice_id)!;
          return {
            ...n,
            invoice_number: inv.invoice_number,
            invoice_total_paise: inv.total_paise,
            created_at_cursor: n.created_at,
          };
        });
      const sliced = applyTupleCursor(joined, (r) => r.created_at, q, params, limit);
      return { rows: sliced, rowCount: sliced.length };
    }
    if (/FROM atithi_product_v1\.finance_export_artifacts/i.test(q)) {
      const limitMatch = /LIMIT\s+(\d+)/i.exec(q);
      const limit = limitMatch ? Number(limitMatch[1]) : Number(params[params.length - 1]);
      const sliced = applyTupleCursor(
        exportArtifacts.filter((e) => e.tenant_id === currentTenantId),
        (r) => r.created_at,
        q,
        params,
        limit
      );
      return { rows: sliced as unknown as Record<string, unknown>[], rowCount: sliced.length };
    }
    if (/FROM atithi_product_v1\.gst_invoices gi/i.test(q)) {
      const isOwner = q.includes('gi.org_user_id = $1::uuid');
      const ownerId = isOwner ? String(params[0]).toLowerCase() : null;
      const limit = Number(params[params.length - 1]);
      const scoped = invoices.filter(
        (i) => i.tenant_id === currentTenantId && (!ownerId || i.org_user_id === ownerId)
      );
      const sliced = applyTupleCursor(scoped, (r) => r.created_at, q, params, limit);
      return {
        rows: sliced.map((r) => ({ ...r, created_at_cursor: r.created_at })),
        rowCount: sliced.length,
      };
    }
    if (/FROM atithi_product_v1\.finance_worker_pay_terms/i.test(q)) {
      const isWorker = q.includes('worker_id = $1::uuid');
      const workerId = isWorker ? String(params[0]).toLowerCase() : null;
      const limit = Number(params[params.length - 1]);
      const scoped = workerPayTerms.filter(
        (w) => w.tenant_id === currentTenantId && (!workerId || w.worker_id === workerId)
      );
      const sliced = applyTupleCursor(scoped, (r) => r.created_at, q, params, limit);
      return {
        rows: sliced.map((r) => ({ ...r, created_at_cursor: r.created_at })),
        rowCount: sliced.length,
      };
    }

    throw new Error(`Unhandled mock SQL: ${q}`);
  }

  const pool = {
    async query(sql: string, params?: unknown[]) {
      return runQuery(sql, params ?? []);
    },
    async connect() {
      nextTxSeq += 1;
      const txState = { txId: `tx-${nextTxSeq}`, heldLocks: new Set<string>() };
      return {
        async query(sql: string, params?: unknown[]) {
          return runQuery(sql, params ?? [], txState);
        },
        release() {
          releaseAllLocks(txState.txId, txState.heldLocks);
        },
      };
    },
    async end() {},
  } as unknown as QueryablePool;

  return {
    pool,
    advisoryLocks,
    periods,
    proposals,
    adjustmentNotes,
    tdsEntries,
    exportArtifacts,
    unifiedDecisions,
    setRole(opts: { rolsuper?: boolean; rolbypassrls?: boolean }) {
      role.rolsuper = opts.rolsuper ?? false;
      role.rolbypassrls = opts.rolbypassrls ?? false;
    },
    setFailQueries(v: boolean) {
      failQueries = v;
    },
    seedManyProposals(count: number) {
      for (let i = 0; i < count; i += 1) {
        proposals.push({
          id: `ef000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
          tenant_id: TENANT_A,
          proposal_kind: 'EXPORT_SIGNOFF',
          resolution_state: 'OPEN',
          fy_code: '26-27',
          period_month: '2026-12',
          invoice_id: null,
          adjustment_kind: null,
          amount_paise: null,
          taxable_paise: '100000',
          gst_paise: '18000',
          worker_fee_paise: '0',
          quarter_code: null,
          section_code: null,
          subject_role: null,
          subject_user_id: null,
          tax_ref_masked: null,
          tds_rate_bps: null,
          tds_paise: null,
          export_format: 'TALLY_CSV',
          maker_user_id: ADMIN_A1,
          reason: `Seeded finance proposal #${i + 1}`,
          payload_sha256: 'c'.repeat(64),
          idempotency_key: `seed-fin-${i + 1}`,
          created_at: nextTs(),
        });
      }
    },
  };
}

async function createTestFinanceServer(options?: {
  pool?: QueryablePool | null;
  envMap?: Record<string, string | undefined>;
}) {
  let fakeNowMs = Date.parse('2026-12-29T07:00:00.000Z');
  const mfaKeyMaterial = resolveAdminMfaKeyMaterial({
    encKey: TEST_ADMIN_MFA_ENC_KEY,
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
  });
  const mfaService = createInMemoryAdminMfaService({ keyMaterial: mfaKeyMaterial });

  const users: Array<{ id: string; tenantId: string; role: ProductRole; email: string; displayName: string }> = [
    { id: ADMIN_A1, tenantId: TENANT_A, role: 'ADMIN', email: 'admin1@tenant-a.test', displayName: 'Admin One' },
    { id: ADMIN_A2, tenantId: TENANT_A, role: 'ADMIN', email: 'admin2@tenant-a.test', displayName: 'Admin Two' },
    { id: BUYER_A1, tenantId: TENANT_A, role: 'BUYER', email: 'buyer1@tenant-a.test', displayName: 'Buyer One' },
    { id: AGENCY_A1, tenantId: TENANT_A, role: 'AGENCY', email: 'agency1@tenant-a.test', displayName: 'Agency One' },
    { id: WORKER_A1, tenantId: TENANT_A, role: 'WORKER', email: 'worker1@tenant-a.test', displayName: 'Worker One' },
  ];

  const repo = createInMemoryProductRepository({
    seedUsers: users.map((u) => ({
      tenantId: u.tenantId,
      id: u.id,
      email: u.email,
      role: u.role,
      displayName: u.displayName,
      propertyId: null,
      passwordHash: 'test-only-unused-hash',
    })),
  });

  const tokensByUser = new Map<string, { token: string; sessionDigest: string }>();
  for (const u of users) {
    const jti = crypto.randomUUID();
    const token = signProductSessionToken(
      {
        sub: u.id,
        tenantId: u.tenantId,
        role: u.role,
        aud: PRODUCT_TOKEN_AUDIENCE,
        typ: PRODUCT_TOKEN_TYPE,
        jti,
        iat: Math.floor(fakeNowMs / 1000) - 60,
        exp: Math.floor(fakeNowMs / 1000) + 3600,
      },
      TEST_PRODUCT_SECRET
    );
    const tokenHash = hashToken(token);
    await repo.createSession({
      tenantId: u.tenantId,
      jti,
      userId: u.id,
      tokenHash,
      audience: PRODUCT_TOKEN_AUDIENCE,
      expiresAt: new Date(fakeNowMs + 3600_000).toISOString(),
      revokedAt: null,
      createdAt: new Date(fakeNowMs).toISOString(),
    });
    tokensByUser.set(u.id, { token, sessionDigest: tokenHash });
  }

  const adminCookieIssued = buildNewCookieSession({
    tenantId: TENANT_A,
    userId: ADMIN_A1,
    role: 'ADMIN',
    secret: TEST_PRODUCT_SECRET,
    nowMs: fakeNowMs,
  });
  await repo.createCookieSession(adminCookieIssued.record);

  const productApiCtx: ProductApiContext = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    repository: repo,
    nowMs: () => fakeNowMs,
  });
  productApiCtx.adminMfaEncKey = TEST_ADMIN_MFA_ENC_KEY;
  productApiCtx.adminMfaService = mfaService;
  productApiCtx.enforceAdminMfaStepUp = true;

  const envMap = options?.envMap ?? {};
  const finCtx: FinanceControlsApiContext = {
    pool: options?.pool === undefined ? null : options.pool,
    productApiCtx,
    envLookup: (name) => envMap[name],
  };

  const server = http.createServer(async (req, res) => {
    try {
      const handled = await handleFinanceControlsRequest(req, res, finCtx);
      if (!handled && !res.writableEnded) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'NOT_FOUND' }));
      }
    } catch (err) {
      if (!res.writableEnded) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'TEST_HARNESS_ERROR', error: String(err) }));
      }
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    mfaService,
    tokensByUser,
    adminCookieHeader: `${SESSION_COOKIE_NAME}=${adminCookieIssued.rawToken}`,
    adminCsrfToken: adminCookieIssued.csrfToken,
    advanceTimeMs(deltaMs: number) {
      fakeNowMs += deltaMs;
    },
    getNowMs() {
      return fakeNowMs;
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    },
  };
}

async function reqJson(
  url: string,
  opts: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    rawBody?: string;
    jsonBody?: unknown;
  } = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  const method = opts.method ?? 'GET';
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) {
    headers.Authorization = `Bearer ${opts.token}`;
  }
  let body: string | undefined = opts.rawBody;
  if (opts.jsonBody !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.jsonBody);
  }
  const res = await fetch(url, { method, headers, body });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body: json };
}

// ============================================================================
// 5. HTTP Contract Tests
// ============================================================================

test('[V4-09A-HTTP-01] Auth (401), CSRF Origin (403), strict RBAC matrix (403), and 503 DB_UNAVAILABLE / DB_ROLE_UNSAFE guards', async () => {
  const mock = createMockFinancePool();
  const srv = await createTestFinanceServer({ pool: mock.pool });
  try {
    const adminTok = srv.tokensByUser.get(ADMIN_A1)!.token;
    const buyerTok = srv.tokensByUser.get(BUYER_A1)!.token;
    const agencyTok = srv.tokensByUser.get(AGENCY_A1)!.token;
    const workerTok = srv.tokensByUser.get(WORKER_A1)!.token;

    // 1. Unauthenticated -> 401
    for (const p of [
      '/api/v1/finance-controls/overview',
      '/api/v1/finance-controls/periods',
      '/api/v1/finance-controls/proposals',
      '/api/v1/finance-controls/invoices',
      '/api/v1/finance-controls/credit-notes',
      '/api/v1/finance-controls/tds',
      '/api/v1/finance-controls/holds',
      '/api/v1/finance-controls/worker-statements',
    ]) {
      const r = await reqJson(`${srv.baseUrl}${p}`);
      assert.equal(r.status, 401, `Expected 401 for unauth ${p}`);
    }

    // Cookie-auth disallowed cross-origin & missing CSRF -> 403
    const csrfOriginRes = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      headers: {
        Cookie: srv.adminCookieHeader,
        Origin: 'https://evil.example.net',
        'X-CSRF-Token': srv.adminCsrfToken,
      },
      jsonBody: {},
    });
    assert.equal(csrfOriginRes.status, 403);
    assert.equal(csrfOriginRes.body.code, 'ORIGIN_FORBIDDEN');

    const csrfMissingRes = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      headers: {
        Cookie: srv.adminCookieHeader,
        Origin: srv.baseUrl,
      },
      jsonBody: {},
    });
    assert.equal(csrfMissingRes.status, 403);
    assert.equal(csrfMissingRes.body.code, 'CSRF_INVALID');

    // 2. ADMIN-only endpoints reject BUYER/AGENCY/WORKER with 403
    for (const tok of [buyerTok, agencyTok, workerTok]) {
      for (const ep of ['overview', 'periods', 'proposals']) {
        const r = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/${ep}`, { token: tok });
        assert.equal(r.status, 403, `Non-ADMIN must get 403 on ${ep}`);
      }
      const pPost = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
        method: 'POST',
        token: tok,
        jsonBody: {},
      });
      assert.equal(pPost.status, 403);
    }

    // 3. WORKER forbidden from invoices/credit-notes/tds/holds/exports; BUYER forbidden from tds/holds & non-PDF export
    for (const ep of ['invoices', 'credit-notes', 'tds', 'holds']) {
      const r = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/${ep}`, { token: workerTok });
      assert.equal(r.status, 403);
    }
    const buyerTds = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/tds`, { token: buyerTok });
    assert.equal(buyerTds.status, 403);
    const buyerHolds = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/holds`, { token: buyerTok });
    assert.equal(buyerHolds.status, 403);

    const buyerCsvDenied = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/exports/generate`, {
      method: 'POST',
      token: buyerTok,
      jsonBody: { fyCode: '26-27', periodMonth: '2026-12', exportFormat: 'TALLY_CSV', idempotencyKey: 'b-csv-1' },
    });
    assert.equal(buyerCsvDenied.status, 403);

    const agencyTdsCsvDenied = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/exports/generate`, {
      method: 'POST',
      token: agencyTok,
      jsonBody: { fyCode: '26-27', periodMonth: '2026-12', exportFormat: 'TDS_CSV', idempotencyKey: 'a-tdscsv-1' },
    });
    assert.equal(agencyTdsCsvDenied.status, 403);

    // 4. BUYER and AGENCY forbidden from /worker-statements
    assert.equal((await reqJson(`${srv.baseUrl}/api/v1/finance-controls/worker-statements`, { token: buyerTok })).status, 403);
    assert.equal((await reqJson(`${srv.baseUrl}/api/v1/finance-controls/worker-statements`, { token: agencyTok })).status, 403);

    // 5. Unsafe DB role -> 503 DB_ROLE_UNSAFE
    clearFinanceControlsRestrictedDbRoleCacheForPool(mock.pool);
    mock.setRole({ rolsuper: true, rolbypassrls: false });
    const superRes = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/overview`, { token: adminTok });
    assert.equal(superRes.status, 503);
    assert.equal(superRes.body.code, 'DB_ROLE_UNSAFE');

    mock.setRole({ rolsuper: false, rolbypassrls: true });
    clearFinanceControlsRestrictedDbRoleCacheForPool(mock.pool);
    const bypassRes = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/overview`, { token: adminTok });
    assert.equal(bypassRes.status, 503);
    assert.equal(bypassRes.body.code, 'DB_ROLE_UNSAFE');

    // 6. Query failure -> 503 DB_UNAVAILABLE
    mock.setRole({ rolsuper: false, rolbypassrls: false });
    clearFinanceControlsRestrictedDbRoleCacheForPool(mock.pool);
    mock.setFailQueries(true);
    const downRes = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/overview`, { token: adminTok });
    assert.equal(downRes.status, 503);
    assert.equal(downRes.body.code, 'DB_UNAVAILABLE');
  } finally {
    await srv.close();
  }

  // 7. Null pool -> 503 DB_UNAVAILABLE
  const nullSrv = await createTestFinanceServer({ pool: null });
  try {
    const adminTok = nullSrv.tokensByUser.get(ADMIN_A1)!.token;
    const res = await reqJson(`${nullSrv.baseUrl}/api/v1/finance-controls/overview`, { token: adminTok });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'DB_UNAVAILABLE');
  } finally {
    await nullSrv.close();
  }
});

test('[V4-09A-HTTP-02] Period transitions, advisory locks, Maker!=Checker before MFA, <=300s MFA step-up & CN/DN cumulative caps', async () => {
  const mock = createMockFinancePool();
  const srv = await createTestFinanceServer({ pool: mock.pool });
  try {
    const makerTok = srv.tokensByUser.get(ADMIN_A1)!.token;
    const checkerAuth = srv.tokensByUser.get(ADMIN_A2)!;

    // Enroll Checker MFA
    const enrolled = await srv.mfaService.beginEnrollment({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      issuer: 'AtithiOps',
      accountLabel: 'admin2@tenant-a.test',
      sessionDigest: checkerAuth.sessionDigest,
      nowMs: srv.getNowMs(),
    });
    const seedBuf = base32Decode(enrolled.secretBase32);
    await srv.mfaService.confirmEnrollment({
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: checkerAuth.sessionDigest,
      sessionExpiresAt: new Date(srv.getNowMs() + 3600_000).toISOString(),
      enrollmentToken: enrolled.enrollmentToken,
      code: generateTotpCode(seedBuf, srv.getNowMs()),
      nowMs: srv.getNowMs(),
    });

    async function mintCheckerGrant(pathStr: string, targetId: string, body: Record<string, unknown>) {
      return srv.mfaService.issueActionStepUp({
        tenantId: TENANT_A,
        userId: ADMIN_A2,
        sessionDigest: checkerAuth.sessionDigest,
        intentDigest: buildStepUpIntentDigest({
          tenantId: TENANT_A,
          userId: ADMIN_A2,
          action: FINANCE_CONTROL_STEP_UP_ACTION,
          method: 'POST',
          path: pathStr,
          targetId: targetId.toLowerCase(),
          body,
        }),
        nowMs: srv.getNowMs(),
      });
    }

    // 1. Direct advance to CLOSED is blocked (403)
    const directClose = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/periods/advance`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        fyCode: '26-27',
        periodMonth: '2026-12',
        toState: 'CLOSED',
        reason: 'Attempt direct close bypassing proposal',
        idempotencyKey: 'adv-direct-close',
      },
    });
    assert.equal(directClose.status, 403);
    assert.equal(directClose.body.code, 'PROPOSAL_DECISION_REQUIRED');

    // 2. Advance NONE -> DRAFT -> RECONCILED with reconciliation line
    const draftRes = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/periods/advance`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        fyCode: '26-27',
        periodMonth: '2026-12',
        toState: 'DRAFT',
        reason: 'Open December FY26-27 period ledger',
        idempotencyKey: 'adv-draft-2026-12',
      },
    });
    assert.equal(draftRes.status, 201);
    assert.ok(mock.advisoryLocks.some((k) => k.includes(':period:2026-12')));

    const reconRes = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/periods/advance`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        fyCode: '26-27',
        periodMonth: '2026-12',
        toState: 'RECONCILED',
        reason: 'Reconciled December GST and direct bank DBT totals',
        idempotencyKey: 'adv-recon-2026-12',
        reconciliationLine: {
          lineKind: 'INVOICE_MATCH',
          expectedPaise: '354000',
          recordedPaise: '354000',
          matchStatus: 'MATCHED',
          invoiceId: INV_BUYER_1,
        },
      },
    });
    assert.equal(reconRes.status, 201);

    // 3. Propose PERIOD_CLOSE -> auto-transitions RECONCILED -> PROPOSED
    const closePropRes = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        proposalKind: 'PERIOD_CLOSE',
        fyCode: '26-27',
        periodMonth: '2026-12',
        reason: 'Submit December period close pack for Checker sign-off',
        idempotencyKey: 'prop-close-2026-12',
      },
    });
    assert.equal(closePropRes.status, 201);
    const closePropId = String((closePropRes.body.proposal as Record<string, unknown>).id);
    const decidePath = `/api/v1/finance-controls/proposals/${closePropId}/decide`;
    const decideBody = { decision: 'APPROVED', reason: 'Verified reconciliation and closing period' };

    // Maker != Checker blocks ADMIN_A1 before MFA
    const selfApprove = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: makerTok,
      jsonBody: decideBody,
    });
    assert.equal(selfApprove.status, 403);
    assert.equal(selfApprove.body.code, 'SELF_APPROVAL_FORBIDDEN');

    // Missing MFA header -> 403 MFA_STEP_UP_REQUIRED
    const missingMfa = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      jsonBody: decideBody,
    });
    assert.equal(missingMfa.status, 403);
    assert.equal(missingMfa.body.code, 'MFA_STEP_UP_REQUIRED');

    // Wrong intent MFA grant -> 403 STEP_UP_INTENT_MISMATCH
    const wrongGrant = await mintCheckerGrant(decidePath, closePropId, {
      decision: 'REJECTED',
      reason: decideBody.reason,
    });
    const mismatchRes = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      headers: { 'X-MFA-Step-Up': wrongGrant.stepUpToken },
      jsonBody: decideBody,
    });
    assert.equal(mismatchRes.status, 403);
    assert.equal(mismatchRes.body.code, 'STEP_UP_INTENT_MISMATCH');

    // Expired MFA grant (>300s) -> 403 STEP_UP_EXPIRED
    assert.equal(FINANCE_CONTROL_STEP_UP_TTL_SEC, 300);
    const expiringGrant = await mintCheckerGrant(decidePath, closePropId, decideBody);
    srv.advanceTimeMs(301_000);
    const expiredRes = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      headers: { 'X-MFA-Step-Up': expiringGrant.stepUpToken },
      jsonBody: decideBody,
    });
    assert.equal(expiredRes.status, 403);
    assert.equal(expiredRes.body.code, 'STEP_UP_EXPIRED');

    // Valid grant approves PERIOD_CLOSE -> CLOSED + unified_approval_decisions 'FINANCE_CONTROL'
    const validCloseGrant = await mintCheckerGrant(decidePath, closePropId, decideBody);
    const closeOk = await reqJson(`${srv.baseUrl}${decidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      headers: { 'X-MFA-Step-Up': validCloseGrant.stepUpToken },
      jsonBody: decideBody,
    });
    assert.equal(closeOk.status, 200);
    assert.equal((closeOk.body.createdArtifact as Record<string, unknown>).toState, 'CLOSED');
    assert.equal(mock.unifiedDecisions.some((d) => d.kind === 'FINANCE_CONTROL' && d.target_id === closePropId), true);

    // 4. Reopen flow: CLOSED -> REOPENED via proposal + Maker!=Checker + MFA
    const reopenProp = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        proposalKind: 'PERIOD_REOPEN',
        fyCode: '26-27',
        periodMonth: '2026-12',
        reason: 'Reopen period to post supplementary GST credit note',
        idempotencyKey: 'prop-reopen-2026-12',
      },
    });
    assert.equal(reopenProp.status, 201);
    const reopenId = String((reopenProp.body.proposal as Record<string, unknown>).id);
    const reopenDecidePath = `/api/v1/finance-controls/proposals/${reopenId}/decide`;
    const reopenBody = { decision: 'APPROVED', reason: 'Approved period reopen for supplementary note' };
    const reopenGrant = await mintCheckerGrant(reopenDecidePath, reopenId, reopenBody);
    const reopenOk = await reqJson(`${srv.baseUrl}${reopenDecidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      headers: { 'X-MFA-Step-Up': reopenGrant.stepUpToken },
      jsonBody: reopenBody,
    });
    assert.equal(reopenOk.status, 200);
    assert.equal((reopenOk.body.createdArtifact as Record<string, unknown>).toState, 'REOPENED');

    // 5. CN & DN cumulative cap enforcement (invoice total 118000 paise)
    const cnProp1 = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        proposalKind: 'CN_ISSUE',
        fyCode: '26-27',
        periodMonth: '2026-12',
        invoiceId: INV_BUYER_1,
        amountPaise: '50000',
        reason: 'Credit note for shift cancellation adjustment',
        idempotencyKey: 'cn-prop-1',
      },
    });
    assert.equal(cnProp1.status, 201);
    const cn1Id = String((cnProp1.body.proposal as Record<string, unknown>).id);
    const cn1DecidePath = `/api/v1/finance-controls/proposals/${cn1Id}/decide`;
    const cn1Body = { decision: 'APPROVED', reason: 'Approved buyer credit note 50000p' };
    const cn1Grant = await mintCheckerGrant(cn1DecidePath, cn1Id, cn1Body);
    const cn1Decide = await reqJson(`${srv.baseUrl}${cn1DecidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      headers: { 'X-MFA-Step-Up': cn1Grant.stepUpToken },
      jsonBody: cn1Body,
    });
    assert.equal(cn1Decide.status, 200);

    // CN exceeding remaining headroom (50000 + 68001 > 118000) -> 422 CN_CAP_EXCEEDED
    const cnOverCap = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        proposalKind: 'CN_ISSUE',
        fyCode: '26-27',
        periodMonth: '2026-12',
        invoiceId: INV_BUYER_1,
        amountPaise: '68001',
        reason: 'Attempt CN exceeding cumulative invoice total',
        idempotencyKey: 'cn-prop-over',
      },
    });
    assert.equal(cnOverCap.status, 422);
    assert.equal(cnOverCap.body.code, 'CN_CAP_EXCEEDED');

    // Valid DN (90000 <= 118000) -> approved, then cumulative DN (90000 + 28001 > 118000) -> 422 DN_CAP_EXCEEDED
    const dnProp1 = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        proposalKind: 'DN_ISSUE',
        fyCode: '26-27',
        periodMonth: '2026-12',
        invoiceId: INV_BUYER_1,
        amountPaise: '90000',
        reason: 'Debit note for approved extra staffing hours',
        idempotencyKey: 'dn-prop-1',
      },
    });
    assert.equal(dnProp1.status, 201);
    const dn1Id = String((dnProp1.body.proposal as Record<string, unknown>).id);
    const dn1DecidePath = `/api/v1/finance-controls/proposals/${dn1Id}/decide`;
    const dn1Body = { decision: 'APPROVED', reason: 'Approved buyer debit note 90000p' };
    const dn1Grant = await mintCheckerGrant(dn1DecidePath, dn1Id, dn1Body);
    const dn1Decide = await reqJson(`${srv.baseUrl}${dn1DecidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      headers: { 'X-MFA-Step-Up': dn1Grant.stepUpToken },
      jsonBody: dn1Body,
    });
    assert.equal(dn1Decide.status, 200);

    const dnOverCap = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        proposalKind: 'DN_ISSUE',
        fyCode: '26-27',
        periodMonth: '2026-12',
        invoiceId: INV_BUYER_1,
        amountPaise: '28001',
        reason: 'Attempt DN exceeding cumulative invoice cap',
        idempotencyKey: 'dn-prop-over',
      },
    });
    assert.equal(dnOverCap.status, 422);
    assert.equal(dnOverCap.body.code, 'DN_CAP_EXCEEDED');

    // 6. P0-05: Missing required TDS or EXPORT_SIGNOFF metadata fails closed (400)
    const missingTdsMeta = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        proposalKind: 'TDS_ENTRY_APPROVE',
        fyCode: '26-27',
        periodMonth: '2026-12',
        amountPaise: '100000',
        subjectUserId: BUYER_A1,
        taxRefMasked: 'XXJ9988TAX',
        reason: 'Missing quarter, section, role, rateBps must fail closed',
        idempotencyKey: 'tds-missing-meta',
      },
    });
    assert.equal(missingTdsMeta.status, 400);

    const missingExportFmt = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        proposalKind: 'EXPORT_SIGNOFF',
        fyCode: '26-27',
        periodMonth: '2026-12',
        reason: 'Missing exportFormat must fail closed',
        idempotencyKey: 'exp-missing-fmt',
      },
    });
    assert.equal(missingExportFmt.status, 400);

    // 7. P0-01: TDS_ENTRY_APPROVE persists non-default metadata and copies EXACT fields without fallback
    const tdsProp = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        proposalKind: 'TDS_ENTRY_APPROVE',
        fyCode: '26-27',
        periodMonth: '2026-12',
        tdsQuarter: 'Q3',
        tdsSection: '194J',
        subjectRole: 'BUYER',
        subjectUserId: BUYER_A1,
        taxRefMasked: 'XXJ9988TAX',
        tdsRateBps: 1000,
        amountPaise: '100000',
        reason: 'Approve Q3 Section 194J buyer withholding entry',
        idempotencyKey: 'tds-prop-1',
      },
    });
    assert.equal(tdsProp.status, 201);
    const tdsPropObj = tdsProp.body.proposal as Record<string, unknown>;
    assert.equal(tdsPropObj.quarterCode, 'Q3');
    assert.equal(tdsPropObj.sectionCode, '194J');
    assert.equal(tdsPropObj.subjectRole, 'BUYER');
    assert.equal(tdsPropObj.subjectUserId, BUYER_A1);
    assert.equal(tdsPropObj.taxRefMasked, 'XXJ9988TAX');
    assert.equal(tdsPropObj.tdsRateBps, 1000);
    assert.equal(tdsPropObj.tdsPaise, '10000');

    const tdsPropId = String(tdsPropObj.id);
    const tdsDecidePath = `/api/v1/finance-controls/proposals/${tdsPropId}/decide`;
    const tdsBody = { decision: 'APPROVED', reason: 'Verified Q3 194J TDS computation' };
    const tdsGrant = await mintCheckerGrant(tdsDecidePath, tdsPropId, tdsBody);
    const tdsDecide = await reqJson(`${srv.baseUrl}${tdsDecidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      headers: { 'X-MFA-Step-Up': tdsGrant.stepUpToken },
      jsonBody: tdsBody,
    });
    assert.equal(tdsDecide.status, 200);
    const tdsArtifact = tdsDecide.body.createdArtifact as Record<string, unknown>;
    assert.ok(tdsArtifact.tdsEntryId);
    assert.equal(tdsArtifact.quarterCode, 'Q3');
    assert.equal(tdsArtifact.sectionCode, '194J');
    assert.equal(tdsArtifact.subjectRole, 'BUYER');
    assert.equal(tdsArtifact.subjectUserId, BUYER_A1);
    assert.equal(tdsArtifact.taxRefMasked, 'XXJ9988TAX');
    assert.equal(tdsArtifact.grossPaise, '100000');
    assert.equal(tdsArtifact.tdsRateBps, 1000);
    assert.equal(tdsArtifact.tdsPaise, '10000');
    assert.equal(tdsArtifact.netAfterTdsPaise, '90000');

    const persistedTds = mock.tdsEntries.find((e) => e.id === String(tdsArtifact.tdsEntryId));
    assert.ok(persistedTds);
    assert.equal(persistedTds.quarter_code, 'Q3');
    assert.equal(persistedTds.section_code, '194J');
    assert.equal(persistedTds.subject_role, 'BUYER');
    assert.equal(persistedTds.subject_user_id, BUYER_A1);
    assert.notEqual(persistedTds.subject_user_id, ADMIN_A1);
    assert.equal(persistedTds.tax_ref_masked, 'XXJ9988TAX');
    assert.equal(persistedTds.tds_rate_bps, 1000);
    assert.equal(persistedTds.tds_paise, '10000');

    // 8. P0-02: Concurrent double-approval produces strictly 1 success, 1 409 conflict, and 1 posting
    const concProp = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        proposalKind: 'TDS_ENTRY_APPROVE',
        fyCode: '26-27',
        periodMonth: '2026-12',
        tdsQuarter: 'Q4',
        tdsSection: '194H',
        subjectRole: 'AGENCY',
        subjectUserId: AGENCY_A1,
        taxRefMasked: 'XXH5544TAX',
        tdsRateBps: 500,
        amountPaise: '200000',
        reason: 'Concurrent approval serialization verification entry',
        idempotencyKey: 'tds-prop-concurrent',
      },
    });
    assert.equal(concProp.status, 201);
    const concPropId = String((concProp.body.proposal as Record<string, unknown>).id);
    const concPath = `/api/v1/finance-controls/proposals/${concPropId}/decide`;
    const concBody = { decision: 'APPROVED', reason: 'Concurrent checker race check' };
    const [concGrant1, concGrant2] = await Promise.all([
      mintCheckerGrant(concPath, concPropId, concBody),
      mintCheckerGrant(concPath, concPropId, concBody),
    ]);
    const tdsCountBeforeRace = mock.tdsEntries.length;
    const [race1, race2] = await Promise.all([
      reqJson(`${srv.baseUrl}${concPath}`, {
        method: 'POST',
        token: checkerAuth.token,
        headers: { 'X-MFA-Step-Up': concGrant1.stepUpToken },
        jsonBody: concBody,
      }),
      reqJson(`${srv.baseUrl}${concPath}`, {
        method: 'POST',
        token: checkerAuth.token,
        headers: { 'X-MFA-Step-Up': concGrant2.stepUpToken },
        jsonBody: concBody,
      }),
    ]);
    const raceStatuses = [race1.status, race2.status].sort((a, b) => a - b);
    assert.deepEqual(raceStatuses, [200, 409]);
    const failedRace = race1.status === 409 ? race1 : race2;
    assert.equal(failedRace.body.code, 'PROPOSAL_ALREADY_DECIDED');
    assert.equal(mock.tdsEntries.length - tdsCountBeforeRace, 1, 'Concurrent approval must create strictly 1 TDS posting');
    assert.equal(
      mock.unifiedDecisions.filter((d) => d.kind === 'FINANCE_CONTROL' && d.target_id === concPropId).length,
      1,
      'Concurrent approval must record strictly 1 unified_approval_decisions row'
    );

    // 9. P0-04: EXPORT_SIGNOFF stores honest dual-control watermark and requested exportFormat
    const signProp = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      token: makerTok,
      jsonBody: {
        proposalKind: 'EXPORT_SIGNOFF',
        fyCode: '26-27',
        periodMonth: '2026-12',
        exportFormat: 'TALLY_XML',
        taxablePaise: '300000',
        gstPaise: '54000',
        reason: 'Dual-control sign-off for December Tally XML export',
        idempotencyKey: 'exp-signoff-xml-1',
      },
    });
    assert.equal(signProp.status, 201);
    const signPropId = String((signProp.body.proposal as Record<string, unknown>).id);
    const signDecidePath = `/api/v1/finance-controls/proposals/${signPropId}/decide`;
    const signBody = { decision: 'APPROVED', reason: 'Verified December Tally XML export pack' };
    const signGrant = await mintCheckerGrant(signDecidePath, signPropId, signBody);
    const signDecide = await reqJson(`${srv.baseUrl}${signDecidePath}`, {
      method: 'POST',
      token: checkerAuth.token,
      headers: { 'X-MFA-Step-Up': signGrant.stepUpToken },
      jsonBody: signBody,
    });
    assert.equal(signDecide.status, 200);
    const signArt = signDecide.body.createdArtifact as Record<string, unknown>;
    assert.equal(signArt.exportFormat, 'TALLY_XML');
    assert.equal(signArt.watermarkText, 'INTERNAL_CHECKER_SIGNOFF — PENDING CA / IRP FILING');
    assert.equal(String(signArt.watermarkText).includes('CA_APPROVED'), false);
  } finally {
    await srv.close();
  }
});

test('[V4-09A-HTTP-03] Role-scoped reads, Worker Rs.0 Direct DBT (no wallet), PDF/CSV/XML exports, 503 providers, keyset & 405/413', async () => {
  const mock = createMockFinancePool();
  mock.seedManyProposals(110);
  const srv = await createTestFinanceServer({ pool: mock.pool });
  try {
    const adminTok = srv.tokensByUser.get(ADMIN_A1)!.token;
    const buyerTok = srv.tokensByUser.get(BUYER_A1)!.token;
    const agencyTok = srv.tokensByUser.get(AGENCY_A1)!.token;
    const workerTok = srv.tokensByUser.get(WORKER_A1)!.token;

    // 1. BUYER own-scope invoices & FY summary (BIGINT paise strings)
    const buyerInv = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/invoices`, { token: buyerTok });
    assert.equal(buyerInv.status, 200);
    assert.equal(buyerInv.body.workerFeePaise, '0');
    const bItems = buyerInv.body.items as Array<Record<string, unknown>>;
    assert.equal(bItems.length, 1);
    assert.equal(bItems[0].id, INV_BUYER_1);
    assert.equal(bItems[0].totalPaise, '118000');

    // 2. AGENCY own-scope holds & TDS
    const agencyHolds = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/holds`, { token: agencyTok });
    assert.equal(agencyHolds.status, 200);
    assert.equal((agencyHolds.body.items as Array<Record<string, unknown>>)[0].variancePaise, '-5000');
    // [CPO #008 P1] own-agency booking recorded by a COLLEAGUE must be visible (the ownership arm);
    // a line the actor recorded on a booking their agency does NOT own must stay invisible (actor arm).
    const holdIds = (agencyHolds.body.items as Array<Record<string, unknown>>).map((i) => String(i.id));
    assert.ok(holdIds.includes('e4000000-0000-4000-8000-0000000000a2'), 'agency-owned booking line visible');
    assert.ok(!holdIds.includes('e4000000-0000-4000-8000-0000000000a3'), 'non-owned, non-actor line hidden');

    const agencyTds = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/tds`, { token: agencyTok });
    assert.equal(agencyTds.status, 200);
    assert.equal((agencyTds.body.items as Array<Record<string, unknown>>)[0].taxRefMasked, 'XXTAX4321');

    // 3. WORKER own-scope statements: Rs.0 fee, Direct Bank DBT, zero wallet, zero ****0000
    const workerStmts = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/worker-statements`, {
      token: workerTok,
    });
    assert.equal(workerStmts.status, 200);
    assert.equal(workerStmts.body.workerFeePaise, '0');
    assert.equal(workerStmts.body.zeroWorkerFee, true);
    assert.equal(workerStmts.body.walletSupported, false);
    assert.equal(workerStmts.body.settlementChannel, 'DIRECT_BANK_DBT');
    assert.equal(
      JSON.stringify(workerStmts.body).includes('*'.repeat(4) + '0'.repeat(4)),
      false
    );
    const wItems = workerStmts.body.items as Array<Record<string, unknown>>;
    assert.equal(wItems.length, 1);
    assert.equal(wItems[0].netDbtPaise, '135000');
    assert.equal(wItems[0].approvedOvertimeMinutes, 45);
    assert.equal(wItems[0].bankRefMasked, 'XXXX4321');

    // 4. Exports: GST_DRAFT_PDF (%PDF-), TALLY_CSV, TALLY_XML (plain numeric amounts), TDS_CSV (real entries, zero fabricated 194C)
    for (const fmt of ['GST_DRAFT_PDF', 'TALLY_CSV', 'TALLY_XML', 'TDS_CSV'] as const) {
      const expRes = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/exports/generate`, {
        method: 'POST',
        token: adminTok,
        jsonBody: {
          fyCode: '26-27',
          periodMonth: fmt === 'TDS_CSV' ? '2026-11' : '2026-12',
          exportFormat: fmt,
          idempotencyKey: `exp-${fmt}-1`,
        },
      });
      assert.equal(expRes.status, 201, `Export ${fmt} must return 201`);
      assert.equal(expRes.body.watermarkText, 'DRAFT — PENDING CA / IRP SIGN-OFF');
      const buf = Buffer.from(String(expRes.body.contentBase64), 'base64');
      const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(expRes.body.artifactSha256, actualSha);
      if (fmt === 'GST_DRAFT_PDF') {
        assert.equal(buf.slice(0, 5).toString('ascii'), '%PDF-');
      } else if (fmt === 'TALLY_XML') {
        const xmlStr = buf.toString('utf8');
        assert.match(xmlStr, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
        assert.equal(/<AMOUNT>[^<]*(?:Rs\.|,)[^<]*<\/AMOUNT>/.test(xmlStr), false);
      } else if (fmt === 'TDS_CSV') {
        const csvStr = buf.toString('utf8');
        assert.match(csvStr, /TdsSection/);
        assert.match(csvStr, /VERIFIED_DUAL_CONTROL_UNFILED/);
      } else {
        assert.match(buf.toString('utf8'), /InvoiceNumber/);
      }
    }

    // P0-04: Period with 0 verified TDS entries exports empty TDS register CSV without fabricating '194C' from invoices
    const emptyTdsExp = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/exports/generate`, {
      method: 'POST',
      token: adminTok,
      jsonBody: {
        fyCode: '26-27',
        periodMonth: '2026-09',
        exportFormat: 'TDS_CSV',
        idempotencyKey: 'exp-tds-empty-09',
      },
    });
    assert.equal(emptyTdsExp.status, 201);
    assert.equal(emptyTdsExp.body.rowCount, 0);
    const emptyCsv = Buffer.from(String(emptyTdsExp.body.contentBase64), 'base64').toString('utf8');
    assert.equal(emptyCsv.includes('194C'), false, 'Empty TDS period must never fabricate 194C from gst_invoices');

    // P0-05: Referencing an unknown/unapproved proposalId on exports/generate fails closed (404)
    const bogusPropExport = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/exports/generate`, {
      method: 'POST',
      token: adminTok,
      jsonBody: {
        fyCode: '26-27',
        periodMonth: '2026-12',
        exportFormat: 'TALLY_XML',
        proposalId: 'e9000000-0000-4000-8000-000000000099',
        idempotencyKey: 'exp-bogus-prop',
      },
    });
    assert.equal(bogusPropExport.status, 404);

    // 5. Providers honest 503 PROVIDER_NOT_CONFIGURED when env missing
    for (const ep of ['irp-submit', 'razorpayx-payout']) {
      const pRes = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/providers/${ep}`, {
        method: 'POST',
        token: adminTok,
        jsonBody: {},
      });
      assert.equal(pRes.status, 503);
      assert.equal(pRes.body.code, 'PROVIDER_NOT_CONFIGURED');
      assert.equal(pRes.body.status, 'NOT_CONFIGURED');
    }

    // 6. Keyset pagination: default 25, cursor page 2, max 100 clamp, invalid cursor 400
    const page1 = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, { token: adminTok });
    assert.equal(page1.status, 200);
    assert.equal((page1.body.items as unknown[]).length, 25);
    assert.ok(typeof page1.body.nextCursor === 'string' && page1.body.nextCursor.length > 0);

    const page2 = await reqJson(
      `${srv.baseUrl}/api/v1/finance-controls/proposals?cursor=${encodeURIComponent(String(page1.body.nextCursor))}`,
      { token: adminTok }
    );
    assert.equal(page2.status, 200);
    assert.equal((page2.body.items as unknown[]).length, 25);

    const ids1 = new Set((page1.body.items as Array<{ id: string }>).map((x) => x.id));
    for (const item of page2.body.items as Array<{ id: string }>) {
      assert.equal(ids1.has(item.id), false, 'Keyset page 2 must not overlap page 1');
    }

    const maxPage = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals?limit=500`, { token: adminTok });
    assert.equal(maxPage.status, 200);
    assert.equal((maxPage.body.items as unknown[]).length, 100);

    const badCursor = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals?cursor=bad!cursor`, {
      token: adminTok,
    });
    assert.equal(badCursor.status, 400);
    assert.equal(badCursor.body.code, 'INVALID_CURSOR');

    // 7. 405 Method Not Allowed & 413 Payload Too Large keep-alive socket reuse
    const mRes = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/overview`, {
      method: 'POST',
      token: adminTok,
      jsonBody: {},
    });
    assert.equal(mRes.status, 405);

    const largeRes = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/proposals`, {
      method: 'POST',
      token: adminTok,
      rawBody: JSON.stringify({ pad: 'x'.repeat(20 * 1024) }),
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(largeRes.status, 413);
    assert.equal(largeRes.body.code, 'PAYLOAD_TOO_LARGE');

    const reuseOk = await reqJson(`${srv.baseUrl}/api/v1/finance-controls/overview`, { token: adminTok });
    assert.equal(reuseOk.status, 200);
    assert.equal(reuseOk.body.gstIrpStatus, 'NOT_CONFIGURED');
    assert.equal(reuseOk.body.razorpayXStatus, 'NOT_CONFIGURED');
  } finally {
    await srv.close();
  }
});

// ============================================================================
// 6. Live PG16 Test (skipped cleanly when DATABASE_URL is unset)
// ============================================================================

const HAS_DATABASE_URL = Boolean(process.env.DATABASE_URL?.trim());

test(
  '[V4-09A-PG16-01] Migration 035 live PG16 double-apply idempotency, FORCE RLS, and app_runtime SELECT+INSERT only',
  { skip: !HAS_DATABASE_URL ? 'DATABASE_URL not set' : false },
  async () => {
    const pool = createPgPool({ connectionString: process.env.MIGRATION_DATABASE_URL?.trim() || process.env.DATABASE_URL! });
    try {
      const sql = readMigration035Sql();
      await pool.query(sql);
      await pool.query(sql);

      const rlsRes = await pool.query(
        `SELECT relname, relrowsecurity, relforcerowsecurity
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'atithi_product_v1'
            AND relname IN (
              'finance_control_proposals',
              'finance_period_events',
              'finance_reconciliation_lines',
              'finance_worker_pay_terms',
              'finance_tds_entries',
              'finance_export_artifacts'
            )`
      );
      assert.equal(rlsRes.rows.length, 6);
      for (const row of rlsRes.rows) {
        assert.equal(row.relrowsecurity, true);
        assert.equal(row.relforcerowsecurity, true);
      }

      await assert.rejects(() =>
        withTenantTx(pool, { tenantId: TENANT_B, role: 'app_runtime' }, async (c) => {
          await c.query(
            `INSERT INTO atithi_product_v1.finance_worker_pay_terms
               (tenant_id, worker_id, fy_code, period_month, base_pay_paise, overtime_paise, bonus_paise, worker_fee_paise, gross_payable_paise, net_dbt_paise, idempotency_key)
             VALUES ($1::uuid, $2::uuid, '26-27', '2026-12', 10000, 0, 0, 100, 10000, 9900, 'probe-fee-fail')`,
            [TENANT_B, WORKER_A1]
          );
        })
      );
    } finally {
      await pool.end();
    }
  }
);
