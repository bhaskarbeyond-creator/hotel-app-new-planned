import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GstInvoiceNumberingLedger,
  GstNumberingGuardError,
  resolveIndianFiscalYear,
  verifyRegistrySnapshotDigest,
} from './v4GstInvoiceNumberingGuard';

const SUPPLIER_GSTIN = '29' + 'AA' + 'BCP' + '4321' + 'K' + '1' + 'Z' + '5';
const TENANT_ID = 'ten-blr-01';
const AGENCY_ISSUER = 'usr-agency-101';
const ADMIN_CHECKER = 'usr-admin-901';

test('1. Issues valid GST Rule 46 sequential documents and increments series counter cleanly', () => {
  const ledger = new GstInvoiceNumberingLedger();
  const inv1 = ledger.issueDocument({
    tenantId: TENANT_ID,
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: 'AO/2627/INV/0001', // exact 16 chars
    sequenceNumber: 1,
    issuedAtUtcIso: '2026-04-15T10:00:00.000Z',
    issuerActorId: AGENCY_ISSUER,
    issuerRole: 'AGENCY',
    totalInvoicePaise: 590_000n,
  });
  const inv2 = ledger.issueDocument({
    tenantId: TENANT_ID,
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: 'AO/2627/INV/0002',
    sequenceNumber: 2,
    issuedAtUtcIso: '2026-04-16T10:00:00.000Z',
    issuerActorId: AGENCY_ISSUER,
    issuerRole: 'AGENCY',
    totalInvoicePaise: 1_180_000n,
  });

  assert.equal(inv1.fiscalYear, 'FY2026-27');
  assert.equal(inv1.sequenceNumber, 1);
  assert.equal(inv2.sequenceNumber, 2);
  assert.equal(inv1.supplierGstinMasked.startsWith('***********'), true);
});

test('2. Rejects Rule 46 violations (>16 characters or invalid symbols)', () => {
  const ledger = new GstInvoiceNumberingLedger();
  assert.throws(
    () =>
      ledger.issueDocument({
        tenantId: TENANT_ID,
        supplierGstin: SUPPLIER_GSTIN,
        docType: 'TAX_INVOICE',
        documentNumber: 'ATITHI/2026/INV/1', // 17 chars > 16
        sequenceNumber: 1,
        issuedAtUtcIso: '2026-05-01T10:00:00.000Z',
        issuerActorId: AGENCY_ISSUER,
        issuerRole: 'AGENCY',
        totalInvoicePaise: 100_000n,
      }),
    (err: unknown) => err instanceof GstNumberingGuardError && err.code === 'RULE46_LENGTH_EXCEEDED',
  );

  assert.throws(
    () =>
      ledger.issueDocument({
        tenantId: TENANT_ID,
        supplierGstin: SUPPLIER_GSTIN,
        docType: 'TAX_INVOICE',
        documentNumber: 'AO_2627_0001', // underscore forbidden by Rule 46
        sequenceNumber: 1,
        issuedAtUtcIso: '2026-05-01T10:00:00.000Z',
        issuerActorId: AGENCY_ISSUER,
        issuerRole: 'AGENCY',
        totalInvoicePaise: 100_000n,
      }),
    (err: unknown) => err instanceof GstNumberingGuardError && err.code === 'RULE46_INVALID_CHARSET',
  );
});

test('3. Rolls over Indian Financial Year cleanly on April 1 (IST) resetting sequence to 1', () => {
  assert.equal(resolveIndianFiscalYear('2026-03-31T18:29:59.000Z'), 'FY2025-26'); // 23:59:59 IST Mar 31
  assert.equal(resolveIndianFiscalYear('2026-03-31T18:30:00.000Z'), 'FY2026-27'); // 00:00:00 IST Apr 1

  const ledger = new GstInvoiceNumberingLedger();
  const mar31 = ledger.issueDocument({
    tenantId: TENANT_ID,
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: 'AO/2526/0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2026-03-31T12:00:00.000Z',
    issuerActorId: AGENCY_ISSUER,
    issuerRole: 'AGENCY',
    totalInvoicePaise: 100_000n,
  });
  const apr1 = ledger.issueDocument({
    tenantId: TENANT_ID,
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: 'AO/2627/0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2026-04-01T09:00:00.000Z',
    issuerActorId: AGENCY_ISSUER,
    issuerRole: 'AGENCY',
    totalInvoicePaise: 100_000n,
  });

  assert.equal(mar31.fiscalYear, 'FY2025-26');
  assert.equal(apr1.fiscalYear, 'FY2026-27');
});

test('4. Rejects duplicate document numbers within same supplier GSTIN + FY + docType', () => {
  const ledger = new GstInvoiceNumberingLedger();
  ledger.issueDocument({
    tenantId: TENANT_ID,
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: 'AO/2627/0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2026-05-01T10:00:00.000Z',
    issuerActorId: AGENCY_ISSUER,
    issuerRole: 'AGENCY',
    totalInvoicePaise: 100_000n,
  });

  assert.throws(
    () =>
      ledger.issueDocument({
        tenantId: TENANT_ID,
        supplierGstin: SUPPLIER_GSTIN,
        docType: 'TAX_INVOICE',
        documentNumber: 'ao/2627/0001', // case-insensitive duplicate
        sequenceNumber: 2,
        issuedAtUtcIso: '2026-05-02T10:00:00.000Z',
        issuerActorId: AGENCY_ISSUER,
        issuerRole: 'AGENCY',
        totalInvoicePaise: 100_000n,
      }),
    (err: unknown) => err instanceof GstNumberingGuardError && err.code === 'DUPLICATE_INVOICE_NUMBER',
  );
});

test('5. Detects sequence gaps and sequence regressions immediately', () => {
  const ledger = new GstInvoiceNumberingLedger();
  ledger.issueDocument({
    tenantId: TENANT_ID,
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: 'AO/2627/0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2026-05-01T10:00:00.000Z',
    issuerActorId: AGENCY_ISSUER,
    issuerRole: 'AGENCY',
    totalInvoicePaise: 100_000n,
  });

  assert.throws(
    () =>
      ledger.issueDocument({
        tenantId: TENANT_ID,
        supplierGstin: SUPPLIER_GSTIN,
        docType: 'TAX_INVOICE',
        documentNumber: 'AO/2627/0003',
        sequenceNumber: 3, // skipped 2!
        issuedAtUtcIso: '2026-05-02T10:00:00.000Z',
        issuerActorId: AGENCY_ISSUER,
        issuerRole: 'AGENCY',
        totalInvoicePaise: 100_000n,
      }),
    (err: unknown) => err instanceof GstNumberingGuardError && err.code === 'SEQUENCE_GAP_DETECTED',
  );
});

test('6. Forbids hard deletion of issued invoices unconditionally', () => {
  const ledger = new GstInvoiceNumberingLedger();
  assert.throws(
    () => ledger.forbidHardDeleteDocument('AO/2627/0001'),
    (err: unknown) => err instanceof GstNumberingGuardError && err.code === 'HARD_DELETE_FORBIDDEN',
  );
});

test('7. Validates CREDIT_NOTE & DEBIT_NOTE must reference an existing issued TAX_INVOICE', () => {
  const ledger = new GstInvoiceNumberingLedger();
  assert.throws(
    () =>
      ledger.issueDocument({
        tenantId: TENANT_ID,
        supplierGstin: SUPPLIER_GSTIN,
        docType: 'CREDIT_NOTE',
        documentNumber: 'CN/2627/0001',
        sequenceNumber: 1,
        issuedAtUtcIso: '2026-05-02T10:00:00.000Z',
        issuerActorId: AGENCY_ISSUER,
        issuerRole: 'AGENCY',
        totalInvoicePaise: 50_000n,
        originalInvoiceNumber: 'AO/2627/MISSING',
      }),
    (err: unknown) => err instanceof GstNumberingGuardError && err.code === 'ORIGINAL_INVOICE_NOT_FOUND',
  );

  ledger.issueDocument({
    tenantId: TENANT_ID,
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: 'AO/2627/0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2026-05-01T10:00:00.000Z',
    issuerActorId: AGENCY_ISSUER,
    issuerRole: 'AGENCY',
    totalInvoicePaise: 100_000n,
  });

  const cn = ledger.issueDocument({
    tenantId: TENANT_ID,
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'CREDIT_NOTE',
    documentNumber: 'CN/2627/0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2026-05-02T10:00:00.000Z',
    issuerActorId: AGENCY_ISSUER,
    issuerRole: 'AGENCY',
    totalInvoicePaise: 100_000n,
    originalInvoiceNumber: 'AO/2627/0001',
  });
  assert.equal(cn.originalInvoiceNumber, 'AO/2627/0001');
});

test('8. Rejects cancellation by non-ADMIN/BUYER or unauthorized legacy SYSTEM role', () => {
  const ledger = new GstInvoiceNumberingLedger();
  ledger.issueDocument({
    tenantId: TENANT_ID,
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: 'AO/2627/0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2026-05-01T10:00:00.000Z',
    issuerActorId: AGENCY_ISSUER,
    issuerRole: 'AGENCY',
    totalInvoicePaise: 100_000n,
  });
  ledger.issueDocument({
    tenantId: TENANT_ID,
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'CREDIT_NOTE',
    documentNumber: 'CN/2627/0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2026-05-02T10:00:00.000Z',
    issuerActorId: AGENCY_ISSUER,
    issuerRole: 'AGENCY',
    totalInvoicePaise: 100_000n,
    originalInvoiceNumber: 'AO/2627/0001',
  });

  const legacySystem = 'SYS' + 'TEM';
  assert.throws(
    () =>
      ledger.cancelInvoiceWithCreditNote({
        tenantId: TENANT_ID,
        supplierGstin: SUPPLIER_GSTIN,
        fiscalYear: 'FY2026-27',
        documentNumber: 'AO/2627/0001',
        reversalCreditNoteNumber: 'CN/2627/0001',
        checkerActorId: 'usr-sys-01',
        checkerRole: legacySystem,
        checkerMfaStepUpVerified: true,
        checkerMfaVerifiedAtUtcIso: '2026-05-02T10:04:00.000Z',
        cancelledAtUtcIso: '2026-05-02T10:05:00.000Z',
      }),
    (err: unknown) => err instanceof GstNumberingGuardError && err.code === 'UNAUTHORIZED_ROLE',
  );

  assert.throws(
    () =>
      ledger.cancelInvoiceWithCreditNote({
        tenantId: TENANT_ID,
        supplierGstin: SUPPLIER_GSTIN,
        fiscalYear: 'FY2026-27',
        documentNumber: 'AO/2627/0001',
        reversalCreditNoteNumber: 'CN/2627/0001',
        checkerActorId: 'usr-worker-01',
        checkerRole: 'WORKER',
        checkerMfaStepUpVerified: true,
        checkerMfaVerifiedAtUtcIso: '2026-05-02T10:04:00.000Z',
        cancelledAtUtcIso: '2026-05-02T10:05:00.000Z',
      }),
    (err: unknown) => err instanceof GstNumberingGuardError && err.code === 'CHECKER_NOT_ALLOWED',
  );
});

test('9. Blocks maker === checker self-cancellation and approves valid dual-control cancellation', () => {
  const ledger = new GstInvoiceNumberingLedger();
  ledger.issueDocument({
    tenantId: TENANT_ID,
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: 'AO/2627/0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2026-05-01T10:00:00.000Z',
    issuerActorId: AGENCY_ISSUER,
    issuerRole: 'AGENCY',
    totalInvoicePaise: 100_000n,
  });
  ledger.issueDocument({
    tenantId: TENANT_ID,
    supplierGstin: SUPPLIER_GSTIN,
    docType: 'CREDIT_NOTE',
    documentNumber: 'CN/2627/0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2026-05-02T10:00:00.000Z',
    issuerActorId: AGENCY_ISSUER,
    issuerRole: 'AGENCY',
    totalInvoicePaise: 100_000n,
    originalInvoiceNumber: 'AO/2627/0001',
  });

  assert.throws(
    () =>
      ledger.cancelInvoiceWithCreditNote({
        tenantId: TENANT_ID,
        supplierGstin: SUPPLIER_GSTIN,
        fiscalYear: 'FY2026-27',
        documentNumber: 'AO/2627/0001',
        reversalCreditNoteNumber: 'CN/2627/0001',
        checkerActorId: AGENCY_ISSUER,
        checkerRole: 'BUYER',
        checkerMfaStepUpVerified: true,
        checkerMfaVerifiedAtUtcIso: '2026-05-02T10:04:00.000Z',
        cancelledAtUtcIso: '2026-05-02T10:05:00.000Z',
      }),
    (err: unknown) => err instanceof GstNumberingGuardError && err.code === 'MAKER_CHECKER_CONFLICT',
  );

  const cancelled = ledger.cancelInvoiceWithCreditNote({
    tenantId: TENANT_ID,
    supplierGstin: SUPPLIER_GSTIN,
    fiscalYear: 'FY2026-27',
    documentNumber: 'AO/2627/0001',
    reversalCreditNoteNumber: 'CN/2627/0001',
    checkerActorId: ADMIN_CHECKER,
    checkerRole: 'ADMIN',
    checkerMfaStepUpVerified: true,
    checkerMfaVerifiedAtUtcIso: '2026-05-02T10:04:00.000Z',
    cancelledAtUtcIso: '2026-05-02T10:05:00.000Z',
  });
  assert.equal(cancelled.status, 'CANCELLED_REVERSED');
  assert.equal(cancelled.linkedReversalCreditNote, 'CN/2627/0001');
});

test('10. Produces deterministic SHA-256 registry snapshot digest and rejects tampering', () => {
  const l1 = new GstInvoiceNumberingLedger();
  const l2 = new GstInvoiceNumberingLedger();

  for (const ledger of [l1, l2]) {
    ledger.issueDocument({
      tenantId: TENANT_ID,
      supplierGstin: SUPPLIER_GSTIN,
      docType: 'TAX_INVOICE',
      documentNumber: 'AO/2627/0001',
      sequenceNumber: 1,
      issuedAtUtcIso: '2026-05-01T10:00:00.000Z',
      issuerActorId: AGENCY_ISSUER,
      issuerRole: 'AGENCY',
      totalInvoicePaise: 100_000n,
    });
  }

  const snap1 = l1.exportSnapshot();
  const snap2 = l2.exportSnapshot();
  assert.equal(snap1.digestSha256, snap2.digestSha256);
  assert.equal(verifyRegistrySnapshotDigest(snap1), true);
  assert.equal(
    verifyRegistrySnapshotDigest({
      ...snap1,
      documents: [{ ...snap1.documents[0], totalInvoicePaise: '999' }],
    }),
    false,
  );
});

// ---- Audit wave 2 regression tests (R-numbered) ----
const R2_GSTIN = '27AAACH7409R1Z0';

function r2Issue(overrides: Record<string, unknown> = {}) {
  return {
    tenantId: 'tenant-r2-01',
    supplierGstin: R2_GSTIN,
    docType: 'TAX_INVOICE',
    documentNumber: 'INV/R2-0001',
    sequenceNumber: 1,
    issuedAtUtcIso: '2027-01-05T00:00:00Z',
    issuerActorId: 'buyer-r2-01',
    issuerRole: 'BUYER',
    totalInvoicePaise: 100000n,
    ...overrides,
  } as any;
}

function r2Cancel(overrides: Record<string, unknown> = {}) {
  return {
    tenantId: 'tenant-r2-01',
    supplierGstin: R2_GSTIN,
    fiscalYear: 'FY2026-27',
    documentNumber: 'INV/R2-0001',
    reversalCreditNoteNumber: 'CN/R2-0001',
    checkerActorId: 'admin-checker-r2',
    checkerRole: 'ADMIN',
    checkerMfaStepUpVerified: true,
    checkerMfaVerifiedAtUtcIso: '2027-01-06T00:05:00Z',
    cancelledAtUtcIso: '2027-01-06T00:06:00Z',
    ...overrides,
  } as any;
}

test('R1. A second cancellation of an already cancelled invoice is rejected and the audit fields are preserved', () => {
  const L = new GstInvoiceNumberingLedger();
  L.issueDocument(r2Issue());
  L.issueDocument(r2Issue({ docType: 'CREDIT_NOTE', documentNumber: 'CN/R2-0001', originalInvoiceNumber: 'INV/R2-0001' }));
  const first = L.cancelInvoiceWithCreditNote(r2Cancel());
  assert.equal(first.cancelledByActorId, 'admin-checker-r2');
  assert.throws(
    () => L.cancelInvoiceWithCreditNote(r2Cancel({ checkerActorId: 'admin-other-r2', checkerMfaVerifiedAtUtcIso: '2027-01-07T00:05:00Z', cancelledAtUtcIso: '2027-01-07T00:06:00Z' })),
    (e: unknown) => e instanceof GstNumberingGuardError && e.code === 'INVOICE_ALREADY_CANCELLED',
  );
  const snap = L.exportSnapshot();
  const stored = snap.documents.find((d) => d.documentNumber === 'INV/R2-0001');
  assert.equal(stored?.cancelledByActorId, 'admin-checker-r2');
  assert.equal(stored?.cancelledAtUtcIso, '2027-01-06T00:06:00.000Z');
});

test('R2. A credit note whose value exceeds the original invoice is rejected', () => {
  const L = new GstInvoiceNumberingLedger();
  L.issueDocument(r2Issue());
  assert.throws(
    () => L.issueDocument(r2Issue({ docType: 'CREDIT_NOTE', documentNumber: 'CN/R2-0001', originalInvoiceNumber: 'INV/R2-0001', totalInvoicePaise: 100001n })),
    (e: unknown) => e instanceof GstNumberingGuardError && e.code === 'CREDIT_NOTE_VALUE_EXCEEDS_INVOICE',
  );
});

test('R3. A credit note cannot reference an invoice that is already cancelled', () => {
  const L = new GstInvoiceNumberingLedger();
  L.issueDocument(r2Issue());
  L.issueDocument(r2Issue({ docType: 'CREDIT_NOTE', documentNumber: 'CN/R2-0001', originalInvoiceNumber: 'INV/R2-0001' }));
  L.cancelInvoiceWithCreditNote(r2Cancel());
  assert.throws(
    () => L.issueDocument(r2Issue({ docType: 'CREDIT_NOTE', documentNumber: 'CN/R2-0002', sequenceNumber: 2, originalInvoiceNumber: 'INV/R2-0001' })),
    (e: unknown) => e instanceof GstNumberingGuardError && e.code === 'INVOICE_ALREADY_CANCELLED',
  );
});

test('R4. A snapshot whose documentCount is tampered does not verify', () => {
  const L = new GstInvoiceNumberingLedger();
  L.issueDocument(r2Issue());
  const snap = L.exportSnapshot();
  assert.equal(verifyRegistrySnapshotDigest(snap), true);
  assert.equal(verifyRegistrySnapshotDigest({ ...snap, documentCount: 999 }), false);
});

test('R5. A rejected issuer role is not echoed into the error (PAN-shaped input stays out)', () => {
  const L = new GstInvoiceNumberingLedger();
  assert.throws(
    () => L.issueDocument(r2Issue({ issuerRole: 'ABCDE1234F' })),
    (e: unknown) => e instanceof GstNumberingGuardError && !e.message.includes('ABCDE1234F'),
  );
});
