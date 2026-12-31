/**
 * AtithiOps Pack W44 — Bounded Bulk-Action & Tamper-Evident Audit-Trail Contract Tests
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  BulkOpsContractError,
  MAX_BULK_BATCH_SIZE,
  runBoundedBulkAction,
  verifyBatchAuditEntry,
} from './v4BulkOpsAuditContract.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

test('[W44-BULK-01] Executes exact maxBatchSize=100 batch, preserves order/resultMap, and emits verified frozen SHA-256 audit entry', async () => {
  assert.equal(MAX_BULK_BATCH_SIZE, 100);

  const items100 = Array.from({ length: 100 }, (_, i) => ({
    itemId: `worker-item-${String(i + 1).padStart(3, '0')}`,
    safeNote: `Ward 12 shift confirmation #${i + 1}`,
  }));

  const res = await runBoundedBulkAction({
    batchId: 'batch-100-ok',
    tenantId: 'tenant-viz-001',
    actorId: 'admin-user-001',
    actorRole: 'ADMIN',
    action: 'BULK_SHIFT_APPROVAL',
    reasonCode: 'VIZAG_GALA_ROSTER_SIGN_OFF',
    items: items100,
    nowIso: '2026-12-30T18:00:00.000Z',
    executeItem: (item) => ({ approved: item.itemId }),
  });

  assert.equal(res.ok, true);
  assert.equal(res.partialFailure, false);
  assert.equal(res.status, 'ALL_SUCCEEDED');
  assert.equal(res.totalCount, 100);
  assert.equal(res.succeededCount, 100);
  assert.equal(res.failedCount, 0);
  assert.equal(res.results.length, 100);
  assert.equal(res.resultMap['worker-item-001'].status, 'SUCCEEDED');
  assert.equal(res.resultMap['worker-item-100'].status, 'SUCCEEDED');

  assert.equal(Object.isFrozen(res.auditEntry), true);
  assert.equal(Object.isFrozen(res.auditEntry.itemOutcomes), true);
  assert.match(res.auditEntry.digestSha256, /^[a-f0-9]{64}$/);
  assert.equal(verifyBatchAuditEntry(res.auditEntry), true);
});

test('[W44-BULK-02] Never swallows partial failures and maps explicit per-item outcomes deterministically', async () => {
  const res = await runBoundedBulkAction({
    batchId: 'batch-partial-01',
    tenantId: 'tenant-viz-001',
    actorId: 'admin-user-002',
    actorRole: 'ADMIN',
    action: 'BULK_KYC_VERIFY',
    reasonCode: 'MORNING_SHIFT_KYC_SWEEP',
    items: [
      { itemId: 'kyc-001' },
      { itemId: 'kyc-002' },
      { itemId: 'kyc-003' },
      { itemId: 'kyc-004' },
    ],
    nowIso: '2026-12-30T18:05:00.000Z',
    executeItem: async (item) => {
      if (item.itemId === 'kyc-002') {
        throw Object.assign(new Error('Expired KYC document for +91 98765 43210'), {
          code: 'KYC_EXPIRED',
        });
      }
      if (item.itemId === 'kyc-004') {
        throw Object.assign(new Error('Row version conflict'), { code: 'ROW_CONFLICT' });
      }
      return { verified: true };
    },
  });

  // Must NEVER collapse partial failure into ok: true
  assert.equal(res.ok, false);
  assert.equal(res.partialFailure, true);
  assert.equal(res.status, 'PARTIAL_FAILURE');
  assert.equal(res.totalCount, 4);
  assert.equal(res.succeededCount, 2);
  assert.equal(res.failedCount, 2);

  assert.equal(res.resultMap['kyc-001'].status, 'SUCCEEDED');
  assert.equal(res.resultMap['kyc-002'].status, 'FAILED');
  assert.equal(res.resultMap['kyc-002'].errorCode, 'KYC_EXPIRED');
  // Phone PII inside thrown error message must be scrubbed cleanly
  assert.equal(res.resultMap['kyc-002'].errorMessage?.includes('98765'), false);
  assert.equal(res.resultMap['kyc-003'].status, 'SUCCEEDED');
  assert.equal(res.resultMap['kyc-004'].status, 'FAILED');
  assert.equal(res.resultMap['kyc-004'].errorCode, 'ROW_CONFLICT');

  assert.equal(res.auditEntry.outcome, 'PARTIAL_FAILURE');
  assert.equal(res.auditEntry.succeededCount, 2);
  assert.equal(res.auditEntry.failedCount, 2);
  assert.equal(verifyBatchAuditEntry(res.auditEntry), true);
  assert.equal(JSON.stringify(res.auditEntry).includes('98765'), false);
});

test('[W44-BULK-03] Enforces maxBatchSize=100 bound, ADMIN-only role, mandatory reasonCode, unique itemIds, and zero raw PII', async () => {
  // Non-ADMIN roles rejected 403
  for (const role of ['BUYER', 'AGENCY', 'WORKER', 'PUBLIC', '']) {
    await assert.rejects(
      () =>
        runBoundedBulkAction({
          tenantId: 'tenant-1',
          actorId: 'user-1',
          actorRole: role,
          action: 'BULK_APPROVE',
          reasonCode: 'ROUTINE_REVIEW',
          items: [{ itemId: 'item-1' }],
          executeItem: () => 'ok',
        }),
      (err: unknown) =>
        err instanceof BulkOpsContractError &&
        err.status === 403 &&
        err.code === 'ADMIN_ROLE_REQUIRED'
    );
  }

  // Empty (0) or >100 items rejected 400
  await assert.rejects(
    () =>
      runBoundedBulkAction({
        tenantId: 'tenant-1',
        actorId: 'admin-1',
        actorRole: 'ADMIN',
        action: 'BULK_APPROVE',
        reasonCode: 'ROUTINE_REVIEW',
        items: [],
        executeItem: () => 'ok',
      }),
    (err: unknown) =>
      err instanceof BulkOpsContractError && err.code === 'BATCH_SIZE_OUT_OF_BOUNDS'
  );

  const items101 = Array.from({ length: 101 }, (_, i) => ({ itemId: `item-${i}` }));
  await assert.rejects(
    () =>
      runBoundedBulkAction({
        tenantId: 'tenant-1',
        actorId: 'admin-1',
        actorRole: 'ADMIN',
        action: 'BULK_APPROVE',
        reasonCode: 'ROUTINE_REVIEW',
        items: items101,
        executeItem: () => 'ok',
      }),
    (err: unknown) =>
      err instanceof BulkOpsContractError && err.code === 'BATCH_SIZE_OUT_OF_BOUNDS'
  );

  // Missing or >200 char reasonCode rejected
  for (const badReason of ['', '   ', 'R'.repeat(201)]) {
    await assert.rejects(
      () =>
        runBoundedBulkAction({
          tenantId: 'tenant-1',
          actorId: 'admin-1',
          actorRole: 'ADMIN',
          action: 'BULK_APPROVE',
          reasonCode: badReason,
          items: [{ itemId: 'item-1' }],
          executeItem: () => 'ok',
        }),
      (err: unknown) =>
        err instanceof BulkOpsContractError && err.code === 'REASON_CODE_REQUIRED'
    );
  }

  // Raw PII rejected in reasonCode & item safeNote
  for (const piiSample of [
    'Call +91 98765 43210',
    'Aadhaar 1234 5678 9012',
    'PAN ABCDE1234F',
    'GPS 17.6868,83.2185',
    'lead@hotel-example.com',
  ]) {
    await assert.rejects(
      () =>
        runBoundedBulkAction({
          tenantId: 'tenant-1',
          actorId: 'admin-1',
          actorRole: 'ADMIN',
          action: 'BULK_APPROVE',
          reasonCode: piiSample,
          items: [{ itemId: 'item-1' }],
          executeItem: () => 'ok',
        }),
      (err: unknown) => err instanceof BulkOpsContractError && err.code === 'PII_NOT_ALLOWED'
    );
  }

  // Duplicate itemId rejected
  await assert.rejects(
    () =>
      runBoundedBulkAction({
        tenantId: 'tenant-1',
        actorId: 'admin-1',
        actorRole: 'ADMIN',
        action: 'BULK_APPROVE',
        reasonCode: 'ROUTINE_REVIEW',
        items: [{ itemId: 'dup-1' }, { itemId: 'dup-1' }],
        executeItem: () => 'ok',
      }),
    (err: unknown) =>
      err instanceof BulkOpsContractError && err.code === 'DUPLICATE_BATCH_ITEM_ID'
  );
});

test('[W44-BULK-04] Tamper-evident SHA-256 verification detects any modification to batch audit entry', async () => {
  const res = await runBoundedBulkAction({
    batchId: 'batch-tamper-01',
    tenantId: 'tenant-viz-001',
    actorId: 'admin-user-009',
    actorRole: 'ADMIN',
    action: 'BULK_DISPUTE_HOLD',
    reasonCode: 'AUDIT_FREEZE_WINDOW',
    items: [{ itemId: 'disp-1' }, { itemId: 'disp-2' }],
    nowIso: '2026-12-30T18:10:00.000Z',
    executeItem: () => true,
  });

  assert.equal(verifyBatchAuditEntry(res.auditEntry), true);

  // Tamper counts
  assert.equal(
    verifyBatchAuditEntry({ ...res.auditEntry, succeededCount: 1, failedCount: 1 }),
    false
  );
  // Tamper reasonCode
  assert.equal(
    verifyBatchAuditEntry({ ...res.auditEntry, reasonCode: 'FORGED_REASON' }),
    false
  );
  // Tamper itemOutcomes
  assert.equal(
    verifyBatchAuditEntry({
      ...res.auditEntry,
      itemOutcomes: [{ itemId: 'disp-1', status: 'FAILED', errorCode: 'FORGED' }, res.auditEntry.itemOutcomes[1]],
    }),
    false
  );
  // Tamper digest hex
  assert.equal(
    verifyBatchAuditEntry({ ...res.auditEntry, digestSha256: '0'.repeat(64) }),
    false
  );
});

test('[W44-HYGIENE-01] v4BulkOpsAuditContract.ts contains zero privileged role references', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'server', 'v4BulkOpsAuditContract.ts'), 'utf8');
  const forbiddenWord = ['SYS', 'TEM'].join('');
  assert.equal(new RegExp(`\\b${forbiddenWord}\\b`, 'i').test(src), false);
});
