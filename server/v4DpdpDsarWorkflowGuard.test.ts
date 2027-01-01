import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_REDACTABLE_PII_CATEGORIES,
  DsarWorkflowError,
  containsRawPii,
  evaluateDsarSla,
  scrubAuditPayload,
  scrubPiiText,
  submitDsarRequest,
  transitionDsarWorkflow,
  verifyDsarReceiptHash,
  type DsarActor,
  type DsarRequestRecord,
} from './v4DpdpDsarWorkflowGuard';

const WORKER_MAKER: DsarActor = {
  actorId: 'usr-worker-101',
  role: 'WORKER',
  tenantId: 'ten-blr-01',
};

const AGENCY_MAKER: DsarActor = {
  actorId: 'usr-agency-202',
  role: 'AGENCY',
  tenantId: 'ten-blr-01',
};

const ADMIN_CHECKER: DsarActor = {
  actorId: 'usr-admin-901',
  role: 'ADMIN',
  tenantId: 'ten-blr-01',
  mfaStepUpVerified: true,
  mfaVerifiedAtIso: '2027-01-01T10:02:00.000Z',
};

const BUYER_CHECKER: DsarActor = {
  actorId: 'usr-buyer-501',
  role: 'BUYER',
  tenantId: 'ten-blr-01',
  mfaStepUpVerified: true,
  mfaVerifiedAtIso: '2027-01-01T10:02:00.000Z',
};

function advanceToProcessing(record: DsarRequestRecord): DsarRequestRecord {
  const s1 = transitionDsarWorkflow(record, {
    targetState: 'IDENTITY_PENDING',
    checker: ADMIN_CHECKER,
    transitionedAtIso: '2027-01-01T10:03:00.000Z',
    reasonNote: '72h acknowledgement dispatched and identity token requested.',
  });
  const s2 = transitionDsarWorkflow(s1, {
    targetState: 'IDENTITY_VERIFIED',
    checker: ADMIN_CHECKER,
    transitionedAtIso: '2027-01-01T10:04:00.000Z',
    reasonNote: 'OTP identity challenge verified cleanly.',
  });
  return transitionDsarWorkflow(s2, {
    targetState: 'PROCESSING',
    checker: ADMIN_CHECKER,
    transitionedAtIso: '2027-01-01T10:05:00.000Z',
    reasonNote: 'Executing DSAR processing pipeline.',
  });
}

test('1. Happy-path ACCESS export and clean ERASURE (no statutory ledgers) complete with valid SHA-256 receipts', () => {
  const registry = new Map<string, DsarRequestRecord>();
  const submitted = submitDsarRequest(
    {
      requestId: 'dsar-access-001',
      idempotencyKey: 'idem-access-001',
      tenantId: 'ten-blr-01',
      subjectPseudoId: 'subj-pseudo-101',
      requestType: 'ACCESS',
      maker: WORKER_MAKER,
      summaryNote: 'Worker requested DPDP Section 11 data access summary.',
      submittedAtIso: '2027-01-01T10:00:00.000Z',
    },
    registry,
  );
  assert.equal(submitted.created, true);
  assert.equal(submitted.record.state, 'SUBMITTED');
  assert.equal(verifyDsarReceiptHash(submitted.record), true);

  const processing = advanceToProcessing(submitted.record);
  const completedAccess = transitionDsarWorkflow(processing, {
    targetState: 'COMPLETED',
    checker: BUYER_CHECKER,
    transitionedAtIso: '2027-01-01T10:06:00.000Z',
    reasonNote: 'Encrypted DPDP access export delivered.',
    exportBundleDigestSha256: 'a'.repeat(64),
  });

  assert.equal(completedAccess.state, 'COMPLETED');
  assert.equal(completedAccess.exportBundleDigestSha256, 'a'.repeat(64));
  assert.equal(verifyDsarReceiptHash(completedAccess), true);

  // Clean erasure without statutory ledgers -> COMPLETED
  const erasureSub = submitDsarRequest({
    requestId: 'dsar-erase-clean-002',
    idempotencyKey: 'idem-erase-clean-002',
    tenantId: 'ten-blr-01',
    subjectPseudoId: 'subj-pseudo-102',
    requestType: 'ERASURE',
    maker: AGENCY_MAKER,
    summaryNote: 'Onboarding abandoned before shift settlement; erase profile.',
    submittedAtIso: '2027-01-01T10:00:00.000Z',
  });
  const erasureProc = advanceToProcessing(erasureSub.record);
  const erasureDone = transitionDsarWorkflow(erasureProc, {
    targetState: 'COMPLETED',
    checker: ADMIN_CHECKER,
    transitionedAtIso: '2027-01-01T10:06:00.000Z',
    reasonNote: 'All PII categories redacted cleanly.',
    redactedPiiCategories: ALL_REDACTABLE_PII_CATEGORIES,
  });
  assert.equal(erasureDone.state, 'COMPLETED');
  assert.equal(verifyDsarReceiptHash(erasureDone), true);
});

test('2. Statutory legal-hold partial erasure preserves pseudonymized GST/EPFO/tax ledgers while redacting all PII', () => {
  const sub = submitDsarRequest({
    requestId: 'dsar-erase-tax-003',
    idempotencyKey: 'idem-erase-tax-003',
    tenantId: 'ten-blr-01',
    subjectPseudoId: 'subj-pseudo-103',
    requestType: 'ERASURE',
    maker: WORKER_MAKER,
    summaryNote: 'Completed paid shifts; requests erasure.',
    statutoryHoldCategories: ['GST_INVOICE_LEDGER', 'EPFO_ESIC_LEDGER', 'PAYROLL_SETTLEMENT_LEDGER'],
    submittedAtIso: '2027-01-01T10:00:00.000Z',
  });
  const proc = advanceToProcessing(sub.record);

  // Attempting full COMPLETED must fail closed
  assert.throws(
    () =>
      transitionDsarWorkflow(proc, {
        targetState: 'COMPLETED',
        checker: ADMIN_CHECKER,
        transitionedAtIso: '2027-01-01T10:06:00.000Z',
        reasonNote: 'Cannot skip statutory legal hold.',
        redactedPiiCategories: ALL_REDACTABLE_PII_CATEGORIES,
      }),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'STATUTORY_RETENTION_REQUIRES_LEGAL_HOLD',
  );

  // LEGAL_HOLD_PARTIAL succeeds with pseudonymized ledgers & full PII redaction
  const legalHoldDone = transitionDsarWorkflow(proc, {
    targetState: 'LEGAL_HOLD_PARTIAL',
    checker: ADMIN_CHECKER,
    transitionedAtIso: '2027-01-01T10:06:00.000Z',
    reasonNote: 'Redacted contact/biometric/bank/UPI; retained statutory tax and EPFO ledgers.',
    redactedPiiCategories: ALL_REDACTABLE_PII_CATEGORIES,
    statutoryLedgers: [
      {
        category: 'GST_INVOICE_LEDGER',
        statutoryAct: 'CGST Act Sec 36',
        retentionYears: 6,
        pseudonymizedRef: 'gst-pseudo-ledger-991a',
      },
      {
        category: 'EPFO_ESIC_LEDGER',
        statutoryAct: 'EPF & MP Act 1952',
        retentionYears: 8,
        pseudonymizedRef: 'epfo-pseudo-ledger-991b',
      },
      {
        category: 'PAYROLL_SETTLEMENT_LEDGER',
        statutoryAct: 'Payment of Wages Act 1936',
        retentionYears: 3,
        pseudonymizedRef: 'payroll-pseudo-ledger-991c',
      },
    ],
  });
  assert.equal(legalHoldDone.state, 'LEGAL_HOLD_PARTIAL');
  // Every declared statutory hold category must be retained (GST, EPFO/ESIC, payroll).
  assert.equal(legalHoldDone.statutoryLedgersRetained.length, 3);
  assert.equal(verifyDsarReceiptHash(legalHoldDone), true);
});

test('3. Rejects unauthorized roles (SYSTEM, OPERATOR) and non-maker / non-checker role misuse', () => {
  const forbiddenRole = 'SYS' + 'TEM';
  assert.throws(
    () =>
      submitDsarRequest({
        requestId: 'dsar-bad-role-01',
        idempotencyKey: 'idem-bad-role-01',
        tenantId: 'ten-blr-01',
        subjectPseudoId: 'subj-01',
        requestType: 'ACCESS',
        maker: { actorId: 'usr-sys-01', role: forbiddenRole, tenantId: 'ten-blr-01' },
        summaryNote: 'Forbidden legacy role attempt.',
        submittedAtIso: '2027-01-01T10:00:00.000Z',
      }),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'UNAUTHORIZED_ROLE',
  );

  // ADMIN cannot submit as self-service WORKER/AGENCY maker
  assert.throws(
    () =>
      submitDsarRequest({
        requestId: 'dsar-admin-maker-01',
        idempotencyKey: 'idem-admin-maker-01',
        tenantId: 'ten-blr-01',
        subjectPseudoId: 'subj-01',
        requestType: 'ACCESS',
        maker: ADMIN_CHECKER,
        summaryNote: 'Admin attempting maker submission.',
        submittedAtIso: '2027-01-01T10:00:00.000Z',
      }),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'MAKER_NOT_ALLOWED',
  );

  // WORKER cannot act as checker
  const sub = submitDsarRequest({
    requestId: 'dsar-worker-check-01',
    idempotencyKey: 'idem-worker-check-01',
    tenantId: 'ten-blr-01',
    subjectPseudoId: 'subj-01',
    requestType: 'ACCESS',
    maker: WORKER_MAKER,
    summaryNote: 'Worker submission.',
    submittedAtIso: '2027-01-01T10:00:00.000Z',
  });
  assert.throws(
    () =>
      transitionDsarWorkflow(sub.record, {
        targetState: 'IDENTITY_PENDING',
        checker: { ...AGENCY_MAKER, mfaStepUpVerified: true, mfaVerifiedAtIso: '2027-01-01T10:02:00.000Z' },
        transitionedAtIso: '2027-01-01T10:03:00.000Z',
        reasonNote: 'Agency attempting checker approval.',
      }),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'CHECKER_NOT_ALLOWED',
  );
});

test('4. Enforces strict maker !== checker dual control', () => {
  const sub = submitDsarRequest({
    requestId: 'dsar-mc-004',
    idempotencyKey: 'idem-mc-004',
    tenantId: 'ten-blr-01',
    subjectPseudoId: 'subj-04',
    requestType: 'CORRECTION',
    maker: WORKER_MAKER,
    summaryNote: 'Correction request.',
    submittedAtIso: '2027-01-01T10:00:00.000Z',
  });

  assert.throws(
    () =>
      transitionDsarWorkflow(sub.record, {
        targetState: 'IDENTITY_PENDING',
        checker: {
          actorId: WORKER_MAKER.actorId,
          role: 'ADMIN',
          tenantId: 'ten-blr-01',
          mfaStepUpVerified: true,
          mfaVerifiedAtIso: '2027-01-01T10:02:00.000Z',
        },
        transitionedAtIso: '2027-01-01T10:03:00.000Z',
        reasonNote: 'Same actor attempting self-approval.',
      }),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'MAKER_CHECKER_CONFLICT',
  );
});

test('5. Blocks checker transitions without valid or fresh MFA step-up verification', () => {
  const sub = submitDsarRequest({
    requestId: 'dsar-mfa-005',
    idempotencyKey: 'idem-mfa-005',
    tenantId: 'ten-blr-01',
    subjectPseudoId: 'subj-05',
    requestType: 'GRIEVANCE',
    maker: WORKER_MAKER,
    summaryNote: 'Grievance escalation.',
    submittedAtIso: '2027-01-01T10:00:00.000Z',
  });

  assert.throws(
    () =>
      transitionDsarWorkflow(sub.record, {
        targetState: 'IDENTITY_PENDING',
        checker: { actorId: 'usr-admin-901', role: 'ADMIN', tenantId: 'ten-blr-01', mfaStepUpVerified: false },
        transitionedAtIso: '2027-01-01T10:03:00.000Z',
        reasonNote: 'No MFA flag.',
      }),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'MFA_STEP_UP_REQUIRED',
  );

  // Expired MFA (> 15m old)
  assert.throws(
    () =>
      transitionDsarWorkflow(sub.record, {
        targetState: 'IDENTITY_PENDING',
        checker: {
          actorId: 'usr-admin-901',
          role: 'ADMIN',
          tenantId: 'ten-blr-01',
          mfaStepUpVerified: true,
          mfaVerifiedAtIso: '2027-01-01T09:30:00.000Z',
        },
        transitionedAtIso: '2027-01-01T10:03:00.000Z',
        reasonNote: 'Stale MFA challenge.',
      }),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'MFA_STEP_UP_EXPIRED',
  );
});

test('6. Accurately detects 72h acknowledgement and 30d resolution SLA breaches', () => {
  const sub = submitDsarRequest({
    requestId: 'dsar-sla-006',
    idempotencyKey: 'idem-sla-006',
    tenantId: 'ten-blr-01',
    subjectPseudoId: 'subj-06',
    requestType: 'ACCESS',
    maker: WORKER_MAKER,
    summaryNote: 'SLA check submission.',
    submittedAtIso: '2027-01-01T00:00:00.000Z',
  });

  const onTrack = evaluateDsarSla(sub.record, '2027-01-03T23:59:00.000Z');
  assert.equal(onTrack.slaVerdict, 'ON_TRACK');
  assert.equal(onTrack.ackBreached, false);

  const ackLate = evaluateDsarSla(sub.record, '2027-01-04T00:01:00.000Z');
  assert.equal(ackLate.ackBreached, true);
  assert.equal(ackLate.resolutionBreached, false);
  assert.equal(ackLate.slaVerdict, 'ACK_SLA_BREACH');

  const bothLate = evaluateDsarSla(sub.record, '2027-02-05T00:00:00.000Z');
  assert.equal(bothLate.ackBreached, true);
  assert.equal(bothLate.resolutionBreached, true);
  assert.equal(bothLate.slaVerdict, 'BOTH_BREACHED');
});

test('7. Scrubs Aadhaar, PAN, phone, UPI, email, IFSC, and bank account literals from logs and audit payloads', () => {
  const rawSample =
    'Worker ' +
    '98765' +
    '43210 PAN ABCDE' +
    '1234F Aadhaar 2345 ' +
    '6789 0123 IFSC HDFC0' +
    '001234 acct 5010029' +
    '3847561 UPI worker' +
    '@oksbi mail a@b.in';

  assert.equal(containsRawPii(rawSample), true);
  const scrubbed = scrubPiiText(rawSample);
  assert.equal(containsRawPii(scrubbed), false);
  assert.ok(scrubbed.includes('[REDACTED_PHONE]'));
  assert.ok(scrubbed.includes('[REDACTED_PAN]'));
  assert.ok(scrubbed.includes('[REDACTED_AADHAAR]'));
  assert.ok(scrubbed.includes('[REDACTED_IFSC]'));
  assert.ok(scrubbed.includes('[REDACTED_BANK_ACCT]'));
  assert.ok(scrubbed.includes('[REDACTED_UPI]'));
  assert.ok(scrubbed.includes('[REDACTED_EMAIL]'));

  const nestedScrubbed = scrubAuditPayload({
    aadhaar: '1234',
    note: rawSample,
  });
  assert.equal(nestedScrubbed.aadhaar, '[REDACTED_FIELD]');
  assert.equal(containsRawPii(nestedScrubbed.note), false);
});

test('8. Rejects invalid state machine skips and terminal state reopen attempts', () => {
  const sub = submitDsarRequest({
    requestId: 'dsar-sm-008',
    idempotencyKey: 'idem-sm-008',
    tenantId: 'ten-blr-01',
    subjectPseudoId: 'subj-08',
    requestType: 'ACCESS',
    maker: WORKER_MAKER,
    summaryNote: 'State machine check.',
    submittedAtIso: '2027-01-01T10:00:00.000Z',
  });

  // Skip IDENTITY_PENDING/VERIFIED -> PROCESSING directly
  assert.throws(
    () =>
      transitionDsarWorkflow(sub.record, {
        targetState: 'PROCESSING',
        checker: ADMIN_CHECKER,
        transitionedAtIso: '2027-01-01T10:03:00.000Z',
        reasonNote: 'Attempting skip.',
      }),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'INVALID_STATE_TRANSITION',
  );

  // Reject from IDENTITY_PENDING -> terminal REJECTED -> cannot transition further
  const pending = transitionDsarWorkflow(sub.record, {
    targetState: 'IDENTITY_PENDING',
    checker: ADMIN_CHECKER,
    transitionedAtIso: '2027-01-01T10:03:00.000Z',
    reasonNote: 'Queued KYC.',
  });
  const rejected = transitionDsarWorkflow(pending, {
    targetState: 'REJECTED',
    checker: ADMIN_CHECKER,
    transitionedAtIso: '2027-01-01T10:04:00.000Z',
    reasonNote: 'Identity mismatch.',
  });
  assert.throws(
    () =>
      transitionDsarWorkflow(rejected, {
        targetState: 'PROCESSING',
        checker: ADMIN_CHECKER,
        transitionedAtIso: '2027-01-01T10:05:00.000Z',
        reasonNote: 'Trying to reopen terminal record.',
      }),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'INVALID_STATE_TRANSITION',
  );
});

test('9. Enforces duplicate request idempotency and rejects mismatched payload reuse', () => {
  const registry = new Map<string, DsarRequestRecord>();
  const baseInput = {
    requestId: 'dsar-idem-009',
    idempotencyKey: 'idem-key-009',
    tenantId: 'ten-blr-01',
    subjectPseudoId: 'subj-09',
    requestType: 'ACCESS' as const,
    maker: WORKER_MAKER,
    summaryNote: 'First access request.',
    submittedAtIso: '2027-01-01T10:00:00.000Z',
  };

  const first = submitDsarRequest(baseInput, registry);
  const replay = submitDsarRequest(baseInput, registry);
  assert.equal(first.created, true);
  assert.equal(replay.created, false);
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.record.receiptSha256, first.record.receiptSha256);

  assert.throws(
    () =>
      submitDsarRequest(
        {
          ...baseInput,
          requestType: 'ERASURE',
        },
        registry,
      ),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'IDEMPOTENCY_CONFLICT',
  );
});

test('10. Rejects malformed timestamps, short/empty identifiers, invalid types, and receipt tampering', () => {
  assert.throws(
    () =>
      submitDsarRequest({
        requestId: '!!bad!!',
        idempotencyKey: 'idem-10',
        tenantId: 'ten-blr-01',
        subjectPseudoId: 'subj-10',
        requestType: 'ACCESS',
        maker: WORKER_MAKER,
        summaryNote: 'Malformed id check.',
        submittedAtIso: '2027-01-01T10:00:00.000Z',
      }),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'MALFORMED_INPUT',
  );

  assert.throws(
    () =>
      submitDsarRequest({
        requestId: 'dsar-bad-date-10',
        idempotencyKey: 'idem-10b',
        tenantId: 'ten-blr-01',
        subjectPseudoId: 'subj-10',
        requestType: 'ACCESS',
        maker: WORKER_MAKER,
        summaryNote: 'Bad timestamp check.',
        submittedAtIso: 'not-an-iso-date',
      }),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'MALFORMED_INPUT',
  );

  const valid = submitDsarRequest({
    requestId: 'dsar-tamper-10',
    idempotencyKey: 'idem-10c',
    tenantId: 'ten-blr-01',
    subjectPseudoId: 'subj-10',
    requestType: 'ACCESS',
    maker: WORKER_MAKER,
    summaryNote: 'Tamper detection test.',
    submittedAtIso: '2027-01-01T10:00:00.000Z',
  }).record;

  assert.equal(verifyDsarReceiptHash({ ...valid, subjectPseudoId: 'subj-other' }), false);
});

test('11. [DSAR-AUDIT] Tampered current record is refused (never re-sealed), idempotent replay binds requestId, strict ISO timestamps', () => {
  const sub = submitDsarRequest({
    requestId: 'dsar-audit-011',
    idempotencyKey: 'idem-audit-011',
    tenantId: 'ten-blr-01',
    subjectPseudoId: 'subj-pseudo-111',
    requestType: 'ACCESS',
    maker: WORKER_MAKER,
    summaryNote: 'Requesting a copy of my data.',
    submittedAtIso: '2027-01-01T10:00:00.000Z',
  });

  // D1: a record whose content was altered after sealing cannot be transitioned (receipt no longer matches).
  const tampered = { ...sub.record, subjectPseudoId: 'subj-pseudo-OTHER' };
  assert.throws(
    () =>
      transitionDsarWorkflow(tampered, {
        targetState: 'IDENTITY_PENDING',
        checker: ADMIN_CHECKER,
        transitionedAtIso: '2027-01-01T10:05:00.000Z',
        reasonNote: 'verify identity',
      }),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'RECEIPT_INTEGRITY_FAILED',
  );

  // D3: replaying the same idempotency key with a different requestId is a conflict, not a silent replay.
  const registry = new Map<string, ReturnType<typeof submitDsarRequest>['record']>();
  submitDsarRequest(
    {
      requestId: 'dsar-audit-011a',
      idempotencyKey: 'idem-audit-011a',
      tenantId: 'ten-blr-01',
      subjectPseudoId: 'subj-pseudo-112',
      requestType: 'ACCESS',
      maker: WORKER_MAKER,
      summaryNote: 'Requesting a copy of my data.',
      submittedAtIso: '2027-01-01T10:00:00.000Z',
    },
    registry,
  );
  assert.throws(
    () =>
      submitDsarRequest(
        {
          requestId: 'dsar-audit-011b',
          idempotencyKey: 'idem-audit-011a',
          tenantId: 'ten-blr-01',
          subjectPseudoId: 'subj-pseudo-112',
          requestType: 'ACCESS',
          maker: WORKER_MAKER,
          summaryNote: 'Requesting a copy of my data.',
          submittedAtIso: '2027-01-01T10:00:00.000Z',
        },
        registry,
      ),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'IDEMPOTENCY_CONFLICT',
  );

  // D4: non-ISO timestamp strings that Date.parse would accept are rejected.
  for (const bad of ['1', 'March 1 2027', '2027-01-01', '2027-01-01 10:00:00']) {
    assert.throws(
      () =>
        submitDsarRequest({
          requestId: 'dsar-audit-011c',
          idempotencyKey: 'idem-audit-011c',
          tenantId: 'ten-blr-01',
          subjectPseudoId: 'subj-pseudo-113',
          requestType: 'ACCESS',
          maker: WORKER_MAKER,
          summaryNote: 'Requesting a copy of my data.',
          submittedAtIso: bad,
        }),
      (err: unknown) => err instanceof DsarWorkflowError && err.code === 'MALFORMED_INPUT',
      `submittedAtIso '${bad}' must be rejected`,
    );
  }
});

test('12. [DSAR-AUDIT] LEGAL_HOLD_PARTIAL must retain a ledger for EVERY declared statutory hold category', () => {
  const sub = submitDsarRequest({
    requestId: 'dsar-audit-012',
    idempotencyKey: 'idem-audit-012',
    tenantId: 'ten-blr-01',
    subjectPseudoId: 'subj-pseudo-121',
    requestType: 'ERASURE',
    maker: WORKER_MAKER,
    summaryNote: 'Erasure with GST and TDS holds.',
    statutoryHoldCategories: ['GST_INVOICE_LEDGER', 'TDS_TAX_LEDGER'],
    submittedAtIso: '2027-01-01T10:00:00.000Z',
  });
  const proc = advanceToProcessing(sub.record);
  assert.throws(
    () =>
      transitionDsarWorkflow(proc, {
        targetState: 'LEGAL_HOLD_PARTIAL',
        checker: ADMIN_CHECKER,
        transitionedAtIso: '2027-01-01T10:06:00.000Z',
        reasonNote: 'Partial hold, TDS only.',
        redactedPiiCategories: ALL_REDACTABLE_PII_CATEGORIES,
        statutoryLedgers: [
          { category: 'TDS_TAX_LEDGER', statutoryAct: 'Income Tax Act 1961', retentionYears: 8, pseudonymizedRef: 'tds-pseudo-1' },
        ],
      }),
    (err: unknown) => err instanceof DsarWorkflowError && err.code === 'STATUTORY_RETENTION_REQUIRES_LEGAL_HOLD' && /GST_INVOICE_LEDGER/.test(err.message),
  );
});

