import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  RETENTION_CLASS_POLICIES,
  evaluatePartitionDropSafety,
  generateChildPartitionDdl,
  parseStrictPartitionName,
  planPartitionArchivalBatch,
  type PartitionDropPlan,
} from './v4PgRetentionArchivalGuard';

const MODULE_PATH = path.resolve(import.meta.dirname, 'v4PgRetentionArchivalGuard.ts');
const VALID_SHA256 = 'a'.repeat(64);

function makeEligibleWebhookPlan(overrides: Partial<PartitionDropPlan> = {}): PartitionDropPlan {
  return {
    schema: 'atithi_product_v1',
    baseTable: 'webhook_events',
    partitionName: 'webhook_events_y2026m01',
    retentionClass: 'webhook_events',
    partitionEndIso: '2026-02-01T00:00:00Z',
    evaluatedAtIso: '2026-06-01T00:00:00Z', // 120d > 90d
    explicitLegalHold: false,
    archiveManifestSha256: VALID_SHA256,
    archiveWormUri: 's3://atithiops-worm-vault-ap-south-1/pg16/webhook_events_y2026m01.tar.zst',
    checkerRole: 'ADMIN',
    checkerActorId: 'admin-ops-lead-01',
    checkerMfaVerified: true,
    checkerMfaGrantId: 'mfa-grant-20260601-01',
    restoreTestPassed: true,
    restoreVerificationReceiptId: 'restore-receipt-20260601-01',
    ...overrides,
  };
}

test('[V4-PGR-01] Zero external deps & valid child partition DDL includes ENABLE + FORCE ROW LEVEL SECURITY and Dec->Jan rollover', () => {
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  assert.equal(/^\s*(?:import|export\s+\*\s+from)\b/m.test(src), false);
  assert.equal(/\brequire\s*\(/.test(src), false);

  const ddl = generateChildPartitionDdl({
    baseTable: 'webhook_events',
    year: 2026,
    month: 12,
    retentionClass: 'webhook_events',
  });
  assert.equal(ddl.partitionName, 'webhook_events_y2026m12');
  assert.equal(ddl.rangeStartIso, '2026-12-01T00:00:00Z');
  assert.equal(ddl.rangeEndIso, '2027-01-01T00:00:00Z');
  assert.equal(ddl.rlsEnabled, true);
  assert.equal(ddl.rlsForced, true);
  assert.match(ddl.sqlScript, /ALTER TABLE atithi_product_v1\.webhook_events_y2026m12 ENABLE ROW LEVEL SECURITY;/);
  assert.match(ddl.sqlScript, /ALTER TABLE atithi_product_v1\.webhook_events_y2026m12 FORCE ROW LEVEL SECURITY;/);
  assert.match(ddl.sqlScript, /CREATE POLICY tenant_isolation ON atithi_product_v1\.webhook_events_y2026m12/);
});

test('[V4-PGR-02] Rejects SQL-injection tokens, reserved keywords, and malformed partition identifiers fail-closed', () => {
  assert.throws(
    () =>
      generateChildPartitionDdl({
        baseTable: 'webhook_events; DROP TABLE bookings;--',
        year: 2026,
        month: 1,
        retentionClass: 'webhook_events',
      }),
    /Unsafe or invalid PostgreSQL baseTable/
  );

  assert.throws(
    () =>
      generateChildPartitionDdl({
        schema: 'public" OR 1=1--',
        baseTable: 'webhook_events',
        year: 2026,
        month: 1,
        retentionClass: 'webhook_events',
      }),
    /Unsafe or invalid PostgreSQL schema/
  );

  assert.equal(parseStrictPartitionName('webhook_events_y2026m13').ok, false);
  assert.equal(parseStrictPartitionName('Webhook_Events_y2026m01').ok, false);
  assert.equal(parseStrictPartitionName('select_y2026m01').ok, false);
});

test('[V4-PGR-03] Blocks archive/drop inside minimum retention window across webhook_events (90d), notifications_log (180d), and attendance_shifts (3y)', () => {
  assert.equal(RETENTION_CLASS_POLICIES.audit_chain.minRetentionDays, 2922);
  assert.equal(RETENTION_CLASS_POLICIES.notifications_log.minRetentionDays, 180);

  const tooYoungWebhook = evaluatePartitionDropSafety(
    makeEligibleWebhookPlan({
      partitionEndIso: '2026-04-01T00:00:00Z',
      evaluatedAtIso: '2026-06-01T00:00:00Z', // 61d < 90d
    })
  );
  assert.equal(tooYoungWebhook.allowed, false);
  assert.ok(tooYoungWebhook.blockCodes.includes('WITHIN_MINIMUM_RETENTION_WINDOW'));

  const tooYoungNotif = evaluatePartitionDropSafety(
    makeEligibleWebhookPlan({
      baseTable: 'notifications_log',
      partitionName: 'notifications_log_y2026m01',
      retentionClass: 'notifications_log',
      partitionEndIso: '2026-02-01T00:00:00Z',
      evaluatedAtIso: '2026-06-01T00:00:00Z', // 120d < 180d
    })
  );
  assert.equal(tooYoungNotif.allowed, false);
  assert.ok(tooYoungNotif.blockCodes.includes('WITHIN_MINIMUM_RETENTION_WINDOW'));
});

test('[V4-PGR-04] Blocks drop when statutory 8y legal-hold class (audit_chain/tax_payroll_ledger) or explicit legal hold is active', () => {
  const auditDrop = evaluatePartitionDropSafety(
    makeEligibleWebhookPlan({
      baseTable: 'audit_chain',
      partitionName: 'audit_chain_y2020m01',
      retentionClass: 'audit_chain',
      partitionEndIso: '2020-02-01T00:00:00Z',
      evaluatedAtIso: '2030-01-01T00:00:00Z', // > 8y, still legal-hold locked
    })
  );
  assert.equal(auditDrop.allowed, false);
  assert.ok(auditDrop.blockCodes.includes('LEGAL_HOLD_ACTIVE'));

  const taxDrop = evaluatePartitionDropSafety(
    makeEligibleWebhookPlan({
      baseTable: 'tax_payroll_ledger',
      partitionName: 'tax_payroll_ledger_y2020m01',
      retentionClass: 'tax_payroll_ledger',
      partitionEndIso: '2020-02-01T00:00:00Z',
      evaluatedAtIso: '2030-01-01T00:00:00Z',
    })
  );
  assert.equal(taxDrop.allowed, false);
  assert.ok(taxDrop.blockCodes.includes('LEGAL_HOLD_ACTIVE'));

  const explicitHold = evaluatePartitionDropSafety(
    makeEligibleWebhookPlan({ explicitLegalHold: true })
  );
  assert.equal(explicitHold.allowed, false);
  assert.ok(explicitHold.blockCodes.includes('LEGAL_HOLD_ACTIVE'));
});

test('[V4-PGR-05] Blocks drop when SHA-256 archive manifest checksum or WORM URI is missing or malformed', () => {
  const noChecksum = evaluatePartitionDropSafety(
    makeEligibleWebhookPlan({ archiveManifestSha256: 'not-a-sha256' })
  );
  assert.equal(noChecksum.allowed, false);
  assert.ok(noChecksum.blockCodes.includes('MISSING_ARCHIVE_CHECKSUM'));

  const badWormUri = evaluatePartitionDropSafety(
    makeEligibleWebhookPlan({ archiveWormUri: 'http://insecure-bucket/file.tar' })
  );
  assert.equal(badWormUri.allowed, false);
  assert.ok(badWormUri.blockCodes.includes('MISSING_WORM_STORAGE_URI'));
});

test('[V4-PGR-06] Rejects non-ADMIN roles (BUYER|AGENCY|WORKER) and forbids SYSTEM/OPERATOR checker roles', () => {
  for (const role of ['BUYER', 'AGENCY', 'WORKER']) {
    const res = evaluatePartitionDropSafety(makeEligibleWebhookPlan({ checkerRole: role }));
    assert.equal(res.allowed, false);
    assert.ok(res.blockCodes.includes('CHECKER_ROLE_NOT_ADMIN'));
  }

  for (const forbidden of ['SYSTEM', 'OPERATOR']) {
    const res = evaluatePartitionDropSafety(makeEligibleWebhookPlan({ checkerRole: forbidden }));
    assert.equal(res.allowed, false);
    assert.ok(res.blockCodes.includes('FORBIDDEN_ROLE'));
  }
});

test('[V4-PGR-07] Blocks drop when ADMIN MFA step-up verification or grant ID is missing', () => {
  const unverifiedMfa = evaluatePartitionDropSafety(
    makeEligibleWebhookPlan({ checkerMfaVerified: false })
  );
  assert.equal(unverifiedMfa.allowed, false);
  assert.ok(unverifiedMfa.blockCodes.includes('MFA_STEP_UP_REQUIRED'));

  const missingGrantId = evaluatePartitionDropSafety(
    makeEligibleWebhookPlan({ checkerMfaGrantId: '' })
  );
  assert.equal(missingGrantId.allowed, false);
  assert.ok(missingGrantId.blockCodes.includes('MFA_STEP_UP_REQUIRED'));
});

test('[V4-PGR-08] Blocks drop when restore verification receipt is missing or restore drill failed', () => {
  const failedRestore = evaluatePartitionDropSafety(
    makeEligibleWebhookPlan({ restoreTestPassed: false })
  );
  assert.equal(failedRestore.allowed, false);
  assert.ok(failedRestore.blockCodes.includes('MISSING_RESTORE_VERIFICATION_RECEIPT'));

  const missingReceiptId = evaluatePartitionDropSafety(
    makeEligibleWebhookPlan({ restoreVerificationReceiptId: null })
  );
  assert.equal(missingReceiptId.allowed, false);
  assert.ok(missingReceiptId.blockCodes.includes('MISSING_RESTORE_VERIFICATION_RECEIPT'));
});

test('[V4-PGR-09] Approves eligible expired non-held archive drop with CONCURRENTLY detach and DROP DDL', () => {
  const res = evaluatePartitionDropSafety(makeEligibleWebhookPlan());
  assert.equal(res.allowed, true);
  assert.equal(res.status, 'APPROVED_FOR_ARCHIVE_DROP');
  assert.deepEqual(res.blockCodes, []);
  assert.equal(res.ageDays, 120);
  assert.equal(res.archiveDdl.length, 2);
  assert.equal(
    res.archiveDdl[0],
    'ALTER TABLE atithi_product_v1.webhook_events DETACH PARTITION atithi_product_v1.webhook_events_y2026m01 CONCURRENTLY;'
  );
  assert.equal(
    res.archiveDdl[1],
    'DROP TABLE atithi_product_v1.webhook_events_y2026m01;'
  );
});

test('[V4-PGR-10] Sorts batch archival plans deterministically without mutating inputs', () => {
  const p1 = makeEligibleWebhookPlan({
    partitionName: 'webhook_events_y2026m03',
    partitionEndIso: '2026-04-01T00:00:00Z',
  });
  const p2 = makeEligibleWebhookPlan({
    baseTable: 'attendance_shifts',
    partitionName: 'attendance_shifts_y2022m01',
    retentionClass: 'attendance_shifts',
    partitionEndIso: '2022-02-01T00:00:00Z',
  });
  const p3 = makeEligibleWebhookPlan({
    partitionName: 'webhook_events_y2026m01',
  });

  const input = [p1, p2, p3];
  const snapshot = structuredClone(input);
  const results = planPartitionArchivalBatch(input);

  assert.deepEqual(
    results.map((r) => `${r.retentionClass}:${r.partitionName}`),
    [
      'attendance_shifts:attendance_shifts_y2022m01',
      'webhook_events:webhook_events_y2026m01',
      'webhook_events:webhook_events_y2026m03',
    ]
  );
  assert.deepEqual(input, snapshot);
});

test('[V4-PGR-11] WORM URI rejects traversal and empty/dot key segments even when the scheme and bucket are valid', () => {
  for (const bad of [
    's3://bucket-name/../../x',
    's3://bucket-name/a/../b/archive.tar',
    's3://bucket-name/./archive.tar',
    's3://bucket-name/a//b.tar',
    'gs://bucket-name/',
  ]) {
    const d = evaluatePartitionDropSafety(makeEligibleWebhookPlan({ archiveWormUri: bad }));
    assert.equal(d.allowed, false, `WORM URI '${bad}' must block the drop`);
    assert.ok(d.blockCodes.includes('MISSING_WORM_STORAGE_URI'), `WORM URI '${bad}' must raise MISSING_WORM_STORAGE_URI`);
  }
  const ok = evaluatePartitionDropSafety(makeEligibleWebhookPlan({ archiveWormUri: 's3://bucket-name/archive/webhook/2020-01.tar' }));
  assert.equal(ok.allowed, true, 'a well-formed WORM URI must still be accepted');
});

test('[V4-PGR-12] Inherited prototype keys are NOT retention classes: forged constructor/toString/__proto__ cannot skip retention or legal hold', () => {
  for (const forged of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    // A 2-week-old partition (inside the 90d window) that would otherwise be approved.
    const fresh = evaluatePartitionDropSafety(
      makeEligibleWebhookPlan({ retentionClass: forged as never, partitionEndIso: '2026-12-15T00:00:00Z' })
    );
    assert.equal(fresh.allowed, false, `forged class '${forged}' must never approve a drop`);
    assert.ok(fresh.blockCodes.includes('INVALID_RETENTION_CLASS'), `forged class '${forged}' must raise INVALID_RETENTION_CLASS`);

    // The 8y legal-hold class must stay locked even when the class is forged.
    const held = evaluatePartitionDropSafety(
      makeEligibleWebhookPlan({
        retentionClass: forged as never,
        baseTable: 'audit_chain',
        partitionName: 'audit_chain_y2024m01',
        partitionEndIso: '2024-02-01T00:00:00Z',
      })
    );
    assert.equal(held.allowed, false, `forged class '${forged}' must not bypass the audit_chain legal hold`);

    assert.throws(
      () => generateChildPartitionDdl({ baseTable: 'webhook_events', year: 2027, month: 1, retentionClass: forged as never }),
      /Unsupported retentionClass/,
      `DDL generation must reject forged class '${forged}'`
    );
  }
});
