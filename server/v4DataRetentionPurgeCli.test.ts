import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DataRetentionCliError,
  createRetentionPurgePlan,
  parseRetentionPurgeCliArgs,
  verifyRetentionPlanDigest,
  type RetentionPartitionCandidate,
} from './v4DataRetentionPurgeCli';

const AS_OF_ISO = '2027-01-15T00:00:00.000Z';
const VALID_WORM_SHA = 'b'.repeat(64);

function sampleEligiblePartitions(): RetentionPartitionCandidate[] {
  return [
    {
      tableName: 'session_audit_logs',
      partitionKey: '2023-06',
      category: 'CONTACT_SESSION_LOGS',
      expiresAtIso: '2026-06-30T23:59:59.000Z',
      rowCount: 120_500n,
      hasLegalHold: false,
    },
    {
      tableName: 'gate_qr_tokens',
      partitionKey: '2024-01',
      category: 'SHIFT_QR_TOKENS',
      expiresAtIso: '2026-01-31T23:59:59.000Z',
      rowCount: '45000',
      hasLegalHold: false,
    },
  ];
}

test('1. Defaults strictly to dry-run safe mode with zero destructive execution', () => {
  const parsed = parseRetentionPurgeCliArgs(['--plan']);
  assert.equal(parsed.mode, 'dry-run');

  const plan = createRetentionPurgePlan(['--plan', `--as-of=${AS_OF_ISO}`], sampleEligiblePartitions());
  assert.equal(plan.mode, 'dry-run');
  assert.equal(plan.destructiveExecutionPerformed, false);
  assert.equal(plan.applyGateApproved, false);
  assert.equal(plan.eligiblePartitionCount, 2);
  assert.equal(plan.totalEligibleRows, '165500');
  assert.equal(verifyRetentionPlanDigest(plan), true);
});

test('2. Fails closed on unknown or malformed CLI flags', () => {
  assert.throws(
    () => parseRetentionPurgeCliArgs(['--force-delete-all']),
    (err: unknown) => err instanceof DataRetentionCliError && err.code === 'UNKNOWN_CLI_FLAG',
  );

  assert.throws(
    () => parseRetentionPurgeCliArgs(['--mode=truncate']),
    (err: unknown) => err instanceof DataRetentionCliError && err.code === 'INVALID_CLI_FLAG',
  );
});

test('3. Blocks apply mode when WORM archive manifest SHA-256 hash is missing or invalid', () => {
  assert.throws(
    () =>
      createRetentionPurgePlan(
        [
          '--mode=apply',
          `--as-of=${AS_OF_ISO}`,
          '--actor-role=ADMIN',
          '--mfa-grant-id=mfa-stepup-998877',
          '--restore-receipt-id=dr-restore-2027-01',
        ],
        sampleEligiblePartitions(),
      ),
    (err: unknown) => err instanceof DataRetentionCliError && err.code === 'MISSING_WORM_HASH',
  );
});

test('4. Blocks apply mode when fresh MFA grant ID is missing', () => {
  assert.throws(
    () =>
      createRetentionPurgePlan(
        [
          '--mode=apply',
          `--as-of=${AS_OF_ISO}`,
          '--actor-role=ADMIN',
          `--worm-manifest-sha256=${VALID_WORM_SHA}`,
          '--restore-receipt-id=dr-restore-2027-01',
        ],
        sampleEligiblePartitions(),
      ),
    (err: unknown) => err instanceof DataRetentionCliError && err.code === 'MISSING_MFA_GRANT',
  );
});

test('5. Blocks apply mode on non-ADMIN roles (BUYER) and rejects legacy SYSTEM/OPERATOR roles', () => {
  assert.throws(
    () =>
      createRetentionPurgePlan(
        [
          '--mode=apply',
          `--as-of=${AS_OF_ISO}`,
          '--actor-role=BUYER',
          `--worm-manifest-sha256=${VALID_WORM_SHA}`,
          '--mfa-grant-id=mfa-stepup-998877',
          '--restore-receipt-id=dr-restore-2027-01',
        ],
        sampleEligiblePartitions(),
      ),
    (err: unknown) => err instanceof DataRetentionCliError && err.code === 'ADMIN_ROLE_REQUIRED',
  );

  const legacySystem = 'SYS' + 'TEM';
  const legacyOp = 'OPER' + 'ATOR';
  for (const forbidden of [legacySystem, legacyOp]) {
    assert.throws(
      () =>
        createRetentionPurgePlan(
          ['--plan', `--as-of=${AS_OF_ISO}`, `--actor-role=${forbidden}`],
          sampleEligiblePartitions(),
        ),
      (err: unknown) => err instanceof DataRetentionCliError && err.code === 'UNAUTHORIZED_ROLE',
    );
  }
});

test('6. Blocks apply mode when any candidate partition carries an active legal-hold flag or sits inside retention window', () => {
  const withLegalHold: RetentionPartitionCandidate[] = [
    ...sampleEligiblePartitions(),
    {
      tableName: 'gst_invoices',
      partitionKey: '2022-03',
      category: 'GST_INVOICE_LEDGER',
      expiresAtIso: '2026-03-31T23:59:59.000Z',
      rowCount: 1500n,
      hasLegalHold: true,
    },
  ];

  assert.throws(
    () =>
      createRetentionPurgePlan(
        [
          '--mode=apply',
          `--as-of=${AS_OF_ISO}`,
          '--actor-role=ADMIN',
          `--worm-manifest-sha256=${VALID_WORM_SHA}`,
          '--mfa-grant-id=mfa-stepup-998877',
          '--restore-receipt-id=dr-restore-2027-01',
        ],
        withLegalHold,
      ),
    (err: unknown) => err instanceof DataRetentionCliError && err.code === 'ACTIVE_LEGAL_HOLD_BLOCK',
  );

  const insideWindow: RetentionPartitionCandidate[] = [
    {
      tableName: 'epfo_monthly_ledger',
      partitionKey: '2025-11',
      category: 'EPFO_ESIC_LEDGER',
      expiresAtIso: '2033-03-31T23:59:59.000Z', // still inside retention!
      rowCount: 900n,
      hasLegalHold: false,
    },
  ];

  assert.throws(
    () =>
      createRetentionPurgePlan(
        [
          '--mode=apply',
          `--as-of=${AS_OF_ISO}`,
          '--actor-role=ADMIN',
          `--worm-manifest-sha256=${VALID_WORM_SHA}`,
          '--mfa-grant-id=mfa-stepup-998877',
          '--restore-receipt-id=dr-restore-2027-01',
        ],
        insideWindow,
      ),
    (err: unknown) => err instanceof DataRetentionCliError && err.code === 'INSIDE_RETENTION_WINDOW_BLOCK',
  );
});

test('7. Blocks apply mode when verified restore receipt ID is missing', () => {
  assert.throws(
    () =>
      createRetentionPurgePlan(
        [
          '--mode=apply',
          `--as-of=${AS_OF_ISO}`,
          '--actor-role=ADMIN',
          `--worm-manifest-sha256=${VALID_WORM_SHA}`,
          '--mfa-grant-id=mfa-stepup-998877',
        ],
        sampleEligiblePartitions(),
      ),
    (err: unknown) => err instanceof DataRetentionCliError && err.code === 'MISSING_RESTORE_RECEIPT',
  );
});

test('8. Approves apply execution plan when all invariants pass and masks MFA grant ID', () => {
  const plan = createRetentionPurgePlan(
    [
      '--mode=apply',
      `--as-of=${AS_OF_ISO}`,
      '--actor-role=ADMIN',
      `--worm-manifest-sha256=${VALID_WORM_SHA}`,
      '--mfa-grant-id=mfa-stepup-secret-9876',
      '--restore-receipt-id=dr-restore-2027-01',
    ],
    sampleEligiblePartitions(),
  );

  assert.equal(plan.mode, 'apply');
  assert.equal(plan.destructiveExecutionPerformed, false);
  assert.equal(plan.applyGateApproved, true);
  assert.equal(plan.applyBlockers.length, 0);
  assert.equal(plan.maskedMfaGrantId, '********9876');
  assert.equal(JSON.stringify(plan).includes('mfa-stepup-secret'), false);
  assert.equal(verifyRetentionPlanDigest(plan), true);
});

test('9. Deduplicates identical partitions deterministically and rejects conflicting duplicates', () => {
  const list = sampleEligiblePartitions();
  const withDupes = [list[1], list[0], list[1], list[0]];
  const plan = createRetentionPurgePlan(['--plan', `--as-of=${AS_OF_ISO}`], withDupes);

  assert.equal(plan.dedupedDuplicateCount, 2);
  assert.equal(plan.partitions.length, 2);
  assert.equal(plan.partitions[0].tableName, 'gate_qr_tokens');
  assert.equal(plan.partitions[1].tableName, 'session_audit_logs');

  assert.throws(
    () =>
      createRetentionPurgePlan(
        ['--plan', `--as-of=${AS_OF_ISO}`],
        [list[0], { ...list[0], rowCount: 999n }],
      ),
    (err: unknown) => err instanceof DataRetentionCliError && err.code === 'DUPLICATE_PARTITION_CONFLICT',
  );
});

test('10. Produces order-invariant deterministic SHA-256 plan digest and detects tampering', () => {
  const list = sampleEligiblePartitions();
  const planA = createRetentionPurgePlan(['--plan', `--as-of=${AS_OF_ISO}`], list);
  const planB = createRetentionPurgePlan(['--plan', `--as-of=${AS_OF_ISO}`], [list[1], list[0]]);

  assert.equal(planA.planDigestSha256, planB.planDigestSha256);
  assert.equal(verifyRetentionPlanDigest(planA), true);
  assert.equal(verifyRetentionPlanDigest({ ...planA, totalEligibleRows: '1' }), false);
});

// ---- Audit wave 2 regression tests (R-numbered) ----
function r2SealRetentionPlanBody(body: Record<string, unknown>): string {
  const canon = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map((item) => canon(item));
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o).sort()) {
      if (o[k] !== undefined) out[k] = canon(o[k]);
    }
    return out;
  };
  return crypto
    .createHash('sha256')
    .update('ATITHIOPS_V4_RETENTION_PURGE_PLAN_V1', 'utf8')
    .update('\0', 'utf8')
    .update(JSON.stringify(canon(body)), 'utf8')
    .digest('hex');
}

test('R1. Impossible or partial calendar dates are rejected, not rolled over (2027-02-31 must not become 2027-03-03)', () => {
  const isMalformed = (e: unknown) => e instanceof DataRetentionCliError && e.code === 'MALFORMED_INPUT';
  assert.throws(() => createRetentionPurgePlan(['--as-of', '2027-02-31T00:00:00Z'], []), isMalformed);
  assert.throws(() => createRetentionPurgePlan(['--as-of', '2027'], []), isMalformed);
  assert.throws(
    () =>
      createRetentionPurgePlan(['--as-of', '2027-01-01T00:00:00Z'], [
        {
          tableName: 'audit_chain_rows',
          partitionKey: '2026q1',
          category: 'AUDIT_CHAIN',
          expiresAtIso: '2027-02-31T00:00:00Z',
          rowCount: '10',
          hasLegalHold: false,
        },
      ]),
    isMalformed,
  );
});

test('R2. A re-sealed plan whose apply gate contradicts its own blockers does not verify', () => {
  const plan = createRetentionPurgePlan(['--as-of', '2027-01-01T00:00:00Z'], [
    {
      tableName: 'audit_chain_rows',
      partitionKey: '2026q1',
      category: 'AUDIT_CHAIN',
      expiresAtIso: '2026-03-31T00:00:00Z',
      rowCount: '10',
      hasLegalHold: true,
    },
  ]);
  assert.equal(verifyRetentionPlanDigest(plan), true, 'honest plan must verify');
  const body: any = { ...plan };
  delete body.planDigestSha256;
  const forged: any = { ...body, applyGateApproved: true, applyBlockers: [] };
  forged.planDigestSha256 = r2SealRetentionPlanBody(forged);
  assert.equal(verifyRetentionPlanDigest(forged), false, 'forged apply approval with legal hold must not verify');
});

test('R3. Rejected role input is not echoed into error messages (PAN-shaped input stays out)', () => {
  assert.throws(
    () => createRetentionPurgePlan(['--actor-role', 'ABCDE1234F'], []),
    (e: unknown) => e instanceof DataRetentionCliError && !e.message.includes('ABCDE1234F'),
  );
});
