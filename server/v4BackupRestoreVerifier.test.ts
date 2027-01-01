import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  DrVerifierError,
  verifyBackupRestoreIntegrity,
  verifyDrReportSignatureDigest,
  type DrBackupRestoreInput,
} from './v4BackupRestoreVerifier';

function sha256Hex(label: string): string {
  return crypto.createHash('sha256').update(label, 'utf8').digest('hex');
}

function buildValidDrInput(): DrBackupRestoreInput {
  return {
    drillId: 'dr-drill-2027-01-01',
    environment: 'staging-ap-south-1',
    pgMajorVersion: 16,
    artifacts: [
      {
        artifactName: 'basebackup/atithi_prod_20270101.tar.zst',
        expectedSha256: sha256Hex('basebackup-v1'),
        actualSha256: sha256Hex('basebackup-v1'),
        sizeBytes: 128_900_441,
      },
      {
        artifactName: 'wal/0000000100000004000000A2.zst',
        expectedSha256: sha256Hex('wal-seg-a2'),
        actualSha256: sha256Hex('wal-seg-a2'),
        sizeBytes: 16_777_216,
      },
    ],
    tables: [
      {
        schema: 'atithi_product_v1',
        table: 'bookings',
        hasTenantIdColumn: true,
        preBackupRowCount: 48_210n,
        postRestoreRowCount: '48210',
        postRestoreRlsEnabled: true,
        postRestoreForceRlsEnabled: true,
      },
      {
        schema: 'atithi_product_v1',
        table: 'gst_invoices',
        hasTenantIdColumn: true,
        preBackupRowCount: 9_007_199_254_740_993n, // > Number.MAX_SAFE_INTEGER
        postRestoreRowCount: '9007199254740993',
        postRestoreRlsEnabled: true,
        postRestoreForceRlsEnabled: true,
      },
      {
        schema: 'atithi_v14',
        table: 'tenants',
        hasTenantIdColumn: false,
        preBackupRowCount: 250n,
        postRestoreRowCount: 250n,
        postRestoreRlsEnabled: true,
        postRestoreForceRlsEnabled: false, // global catalog without tenant_id column
      },
    ],
    runtimeRole: {
      roleName: 'app_runtime',
      isSuperuser: false,
      canBypassRls: false,
    },
    rpoWindow: {
      lastCommittedPointIso: '2027-01-01T07:50:00.000Z',
      outageOrCutoffIso: '2027-01-01T08:00:00.000Z', // 10 minutes <= 15m
    },
    rtoWindow: {
      restoreStartedIso: '2027-01-01T08:02:00.000Z',
      restoreVerifiedIso: '2027-01-01T08:45:00.000Z', // 43 minutes <= 60m
    },
    auditChain: {
      preBackup: {
        headSeq: 4102,
        chainLength: 4102,
        headDigestHex: sha256Hex('audit-head-4102'),
      },
      postRestore: {
        headSeq: 4102,
        chainLength: 4102,
        headDigestHex: sha256Hex('audit-head-4102'),
      },
    },
  };
}

test('1. Verifies valid PG16 backup/restore including > MAX_SAFE_INTEGER BigInt row reconciliation and FORCE RLS', () => {
  const report = verifyBackupRestoreIntegrity(buildValidDrInput());

  assert.equal(report.verdict, 'RESTORE_VERIFIED');
  assert.equal(report.verified, true);
  assert.equal(report.pgMajorVersion, 16);
  assert.equal(report.artifactCount, 2);
  assert.equal(report.tableCount, 3);
  assert.equal(report.tenantScopedTableCount, 2);
  assert.equal(report.totalRowsReconciled, '9007199254789453');
  assert.equal(report.rpoSeconds, 600);
  assert.equal(report.rtoSeconds, 2580);
  assert.equal(report.auditChainVerified, true);
  assert.deepEqual(report.failures, []);
  assert.equal(verifyDrReportSignatureDigest(report), true);
});

test('2. Fails closed on artifact checksum mismatch, manifest tamper, or non-PG16 version', () => {
  const base = buildValidDrInput();
  const badSha = verifyBackupRestoreIntegrity({
    ...base,
    pgMajorVersion: 15,
    artifacts: [
      {
        ...base.artifacts[0],
        actualSha256: sha256Hex('corrupted-dump'),
      },
    ],
  });

  assert.equal(badSha.verdict, 'RESTORE_FAILED');
  assert.equal(badSha.verified, false);
  assert.ok(badSha.failures.some((f) => f.code === 'UNSUPPORTED_PG_VERSION'));
  assert.ok(badSha.failures.some((f) => f.code === 'MANIFEST_CHECKSUM_MISMATCH'));
});

test('3. Fails closed on pre-vs-post row count mismatch, invalid count type, or duplicate table entries', () => {
  const base = buildValidDrInput();
  const rowDrift = verifyBackupRestoreIntegrity({
    ...base,
    tables: [
      {
        ...base.tables[0],
        postRestoreRowCount: '48209', // lost 1 row
      },
      base.tables[0], // duplicate
      {
        ...base.tables[1],
        postRestoreRowCount: 999 as never, // JS number forbidden
      },
    ],
  });

  assert.equal(rowDrift.verdict, 'RESTORE_FAILED');
  assert.ok(rowDrift.failures.some((f) => f.code === 'ROW_COUNT_MISMATCH'));
  assert.ok(rowDrift.failures.some((f) => f.code === 'DUPLICATE_TABLE_ENTRY'));
  assert.ok(rowDrift.failures.some((f) => f.code === 'INVALID_ROW_COUNT'));
});

test('4. Fails closed when any tenant_id table drops ENABLE RLS or FORCE RLS or runtime role gains BYPASSRLS', () => {
  const base = buildValidDrInput();
  const rlsBroken = verifyBackupRestoreIntegrity({
    ...base,
    tables: [
      {
        ...base.tables[0],
        postRestoreForceRlsEnabled: false,
      },
      {
        ...base.tables[1],
        postRestoreRlsEnabled: false,
      },
    ],
    runtimeRole: {
      roleName: 'app_runtime',
      isSuperuser: false,
      canBypassRls: true,
    },
  });

  assert.equal(rlsBroken.verdict, 'RESTORE_FAILED');
  assert.ok(rlsBroken.failures.some((f) => f.code === 'FORCE_RLS_MISSING'));
  assert.ok(rlsBroken.failures.some((f) => f.code === 'RLS_NOT_ENABLED'));
  assert.ok(rlsBroken.failures.some((f) => f.code === 'PRIVILEGED_ROLE_DRIFT'));
});

test('5. Fails closed when RPO > 15m, RTO > 60m, timestamps inverted, or SLA caps loosened', () => {
  const base = buildValidDrInput();
  const slaBreach = verifyBackupRestoreIntegrity({
    ...base,
    rpoWindow: {
      lastCommittedPointIso: '2027-01-01T07:44:59.000Z',
      outageOrCutoffIso: '2027-01-01T08:00:00.000Z', // 901s > 900s
      maxRpoMinutes: 30, // forbidden attempt to waive 15m cap
    },
    rtoWindow: {
      restoreStartedIso: '2027-01-01T08:00:00.000Z',
      restoreVerifiedIso: '2027-01-01T09:00:01.000Z', // 3601s > 3600s
    },
  });

  assert.equal(slaBreach.verdict, 'RESTORE_FAILED');
  assert.ok(slaBreach.failures.some((f) => f.code === 'INVALID_SLA_THRESHOLD'));
  assert.ok(slaBreach.failures.some((f) => f.code === 'RPO_SLA_BREACH'));
  assert.ok(slaBreach.failures.some((f) => f.code === 'RTO_SLA_BREACH'));

  const inverted = verifyBackupRestoreIntegrity({
    ...base,
    rpoWindow: {
      lastCommittedPointIso: '2027-01-01T09:00:00.000Z',
      outageOrCutoffIso: '2027-01-01T08:00:00.000Z',
    },
  });
  assert.equal(inverted.verified, false);
  assert.ok(inverted.failures.some((f) => f.code === 'INVALID_SLA_TIMESTAMPS'));
});

test('6. Fails closed on broken audit-chain sequence or head SHA-256 digest mismatch across restore', () => {
  const base = buildValidDrInput();
  const tamperedDigest = verifyBackupRestoreIntegrity({
    ...base,
    auditChain: {
      preBackup: base.auditChain.preBackup,
      postRestore: {
        ...base.auditChain.postRestore,
        headDigestHex: sha256Hex('audit-head-tampered'),
      },
    },
  });
  assert.equal(tamperedDigest.verdict, 'RESTORE_FAILED');
  assert.equal(tamperedDigest.auditChainVerified, false);
  assert.ok(tamperedDigest.failures.some((f) => f.code === 'AUDIT_CHAIN_DIGEST_MISMATCH'));

  const truncatedChain = verifyBackupRestoreIntegrity({
    ...base,
    auditChain: {
      preBackup: base.auditChain.preBackup,
      postRestore: {
        headSeq: 4100,
        chainLength: 4100,
        headDigestHex: base.auditChain.preBackup.headDigestHex,
      },
    },
  });
  assert.equal(truncatedChain.verdict, 'RESTORE_FAILED');
  assert.ok(truncatedChain.failures.some((f) => f.code === 'AUDIT_CHAIN_CONTINUITY_BROKEN'));
});

test('7. Detects post-generation tampering on DrVerificationReport digest', () => {
  const failed = verifyBackupRestoreIntegrity({
    ...buildValidDrInput(),
    pgMajorVersion: 14,
  });
  assert.equal(verifyDrReportSignatureDigest(failed), true);

  const forged = {
    ...failed,
    verdict: 'RESTORE_VERIFIED' as const,
    verified: true,
  };
  assert.equal(verifyDrReportSignatureDigest(forged), false);
});

test('8. Rejects leaked DB credentials or secret literals in drill metadata or artifact paths', () => {
  assert.throws(
    () =>
      verifyBackupRestoreIntegrity({
        ...buildValidDrInput(),
        drillId: 'postgresql://postgres:secretPass123@10.0.0.5:5432/atithi',
      }),
    (err: unknown) => err instanceof DrVerifierError && err.code === 'SECRET_OR_CREDENTIAL_LEAK',
  );
});

test('9. Manifest SHA-256 computation is order-invariant across backup artifacts', () => {
  const d1 = verifyBackupRestoreIntegrity(buildValidDrInput());
  const d2 = verifyBackupRestoreIntegrity({
    ...buildValidDrInput(),
    artifacts: [...buildValidDrInput().artifacts].reverse(),
  });

  assert.equal(d1.manifestDigestSha256, d2.manifestDigestSha256);
});
