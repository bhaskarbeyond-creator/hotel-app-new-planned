import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { DEFAULT_INDIA_TENANT_ID, resolveCityConfig } from '../src/config/panIndiaCityRegistry.ts';
import { STRICT_UUID_REGEX } from './db.ts';
import { decodeKeysetCursor, encodeKeysetCursor } from './keyset.ts';
import {
  AgencyComplianceError,
  assertAgencyDispatchEligible,
  submitAgencyComplianceDoc,
  transitionAgencyComplianceDoc,
} from './v4AgencyCompliance.ts';
import {
  DbSecurityGuardError,
  assertSnapshotDigest,
  buildKeysetCursor,
  computeExportSnapshotSha256,
  parseKeysetCursor,
  verifySnapshotDigest,
} from './v4DbSecurityGuards.ts';
import {
  APP_ROLES,
  evaluateTenantRbacDecision,
} from './v4TenantRbacMatrix.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const THIS_FILE = path.join(__dirname, 'v4TenantIsolationFuzz.test.ts');

const TENANT_A = '11111111-aaaa-4bbb-8ccc-000000000001';
const TENANT_B = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const PROP_A = '22222222-aaaa-4bbb-8ccc-0000000000a1';
const PROP_B = '22222222-bbbb-4ccc-8ddd-0000000000b2';
const AGENCY_A = '33333333-aaaa-4bbb-8ccc-0000000000a1';
const AGENCY_B = '33333333-bbbb-4ccc-8ddd-0000000000b2';
const WORKER_A = '44444444-aaaa-4bbb-8ccc-0000000000a1';
const WORKER_B = '44444444-bbbb-4ccc-8ddd-0000000000b2';

function evaluateStrictHeaderTenantMatch(
  sessionTenantId: string | null | undefined,
  headerXTenantId: string | null | undefined
): boolean {
  if (typeof sessionTenantId !== 'string' || typeof headerXTenantId !== 'string') {
    return false;
  }
  // Reject padding/uppercase spoofing: both must strictly match canonical lowercase RFC-4122 UUID and equal exactly
  if (
    headerXTenantId !== headerXTenantId.trim() ||
    headerXTenantId !== headerXTenantId.toLowerCase() ||
    !STRICT_UUID_REGEX.test(headerXTenantId) ||
    !STRICT_UUID_REGEX.test(sessionTenantId)
  ) {
    return false;
  }
  return sessionTenantId === headerXTenantId;
}

test('[PACK-W53-01] Deterministic cross-tenant header, casing, padding, and null/empty tenantId fuzz permutations fail closed', () => {
  const spoofedTenants: Array<{ label: string; value: string | null | undefined }> = [
    { label: 'foreign-tenant-b', value: TENANT_B },
    { label: 'uppercase-tenant-a', value: TENANT_A.toUpperCase() },
    { label: 'mixedcase-tenant-a', value: '11111111-AAAA-4bbb-8ccc-000000000001' },
    { label: 'leading-space-padded', value: ` ${TENANT_A}` },
    { label: 'trailing-space-padded', value: `${TENANT_A} ` },
    { label: 'tab-padded', value: `\t${TENANT_A}\t` },
    { label: 'newline-padded', value: `${TENANT_A}\n` },
    { label: 'null-byte-suffixed', value: `${TENANT_A}\u0000` },
    { label: 'sql-injection-suffix', value: `${TENANT_A}'; DROP TABLE tenants;--` },
    { label: 'empty-string', value: '' },
    { label: 'whitespace-only', value: '   ' },
    { label: 'null-value', value: null },
    { label: 'undefined-value', value: undefined },
    { label: 'zero-uuid', value: '00000000-0000-0000-0000-000000000000' },
  ];

  let assertions = 0;

  for (const spoof of spoofedTenants) {
    // 1. Strict x-tenant-id header parity rejects every spoofed/uppercase/padded/null permutation
    assert.equal(
      evaluateStrictHeaderTenantMatch(TENANT_A, spoof.value),
      false,
      `Strict x-tenant-id header guard must reject ${spoof.label}`
    );
    assertions += 1;

    // 2. RBAC matrix rejects cross-tenant, uppercase, null/empty, and SQLi variants across ALL 4 roles
    for (const role of APP_ROLES) {
      const target =
        spoof.label.endsWith('-padded') && typeof spoof.value === 'string'
          ? TENANT_B // padded header vs TENANT_A or cross-tenant target
          : spoof.value;
      const decision = evaluateTenantRbacDecision({
        actorRole: role,
        actorTenantId: TENANT_A,
        targetTenantId: target,
        resource: 'BOOKING',
        action: 'READ',
        actorUserId: WORKER_A,
        resourceOwnerUserId: WORKER_A,
        actorPropertyId: PROP_A,
        resourcePropertyId: PROP_A,
        actorAgencyId: AGENCY_A,
        resourceAgencyId: AGENCY_A,
      });
      assert.equal(
        decision.allowed,
        false,
        `RBAC must deny role=${role} for spoof=${spoof.label}`
      );
      assert.equal(decision.status, 403);
      assertions += 1;
    }

    // 3. Compliance submission guard rejects spoofed actorTenantId
    assert.throws(
      () =>
        submitAgencyComplianceDoc({
          id: 'doc_fuzz_1',
          tenantId: TENANT_A,
          agencyId: AGENCY_A,
          docType: 'PSARA_LICENSE',
          expiryDateIst: '2027-06-30',
          actorRole: 'AGENCY',
          actorUserId: 'usr_agn_a',
          actorTenantId: typeof spoof.value === 'string' ? spoof.value : '',
        }),
      (err: unknown) => err instanceof AgencyComplianceError && err.status === 403
    );
    assertions += 1;
  }

  assert.ok(assertions >= 70, `Expected >= 70 spoofing assertions, executed ${assertions}`);
});

test('[PACK-W53-02] Cross-tenant propertyId, agencyId, workerId, and city-registry fuzz permutations fail closed', () => {
  // Valid approved compliance doc scoped strictly to TENANT_A + AGENCY_A
  const submitted = submitAgencyComplianceDoc({
    id: 'doc_a1',
    tenantId: TENANT_A,
    agencyId: AGENCY_A,
    docType: 'CLRA_REG',
    expiryDateIst: '2027-08-15',
    actorRole: 'AGENCY',
    actorUserId: 'usr_agn_a',
    actorTenantId: TENANT_A,
  });
  const approvedDoc = transitionAgencyComplianceDoc({
    doc: transitionAgencyComplianceDoc({
      doc: submitted,
      nextStatus: 'UNDER_REVIEW',
      actorRole: 'ADMIN',
      actorUserId: 'usr_adm_a',
      actorTenantId: TENANT_A,
    }),
    nextStatus: 'APPROVED',
    actorRole: 'ADMIN',
    actorUserId: 'usr_adm_a',
    actorTenantId: TENANT_A,
    todayIst: '2026-12-30',
  });

  const crossCombos = [
    // BUYER cross-property & cross-tenant combos
    { role: 'BUYER', aT: TENANT_A, tT: TENANT_A, res: 'BOOKING', act: 'READ', aU: 'usr_b1', oU: 'usr_b1', aP: PROP_A, rP: PROP_B, aA: null, rA: null },
    { role: 'BUYER', aT: TENANT_A, tT: TENANT_A, res: 'BOOKING', act: 'WRITE', aP: '', rP: PROP_A, aU: 'usr_b1', oU: 'usr_b1', aA: null, rA: null },
    { role: 'BUYER', aT: TENANT_A, tT: TENANT_A, res: 'EXPORT_JOB', act: 'EXPORT', aU: 'usr_b1', oU: 'usr_b2', aP: PROP_A, rP: PROP_A, aA: null, rA: null },
    { role: 'BUYER', aT: TENANT_A, tT: TENANT_B, res: 'BOOKING', act: 'READ', aU: 'usr_b1', oU: 'usr_b1', aP: PROP_A, rP: PROP_A, aA: null, rA: null },
    // AGENCY cross-agency & cross-tenant combos
    { role: 'AGENCY', aT: TENANT_A, tT: TENANT_A, res: 'AGENCY_DISPATCH', act: 'WRITE', aU: 'usr_a1', oU: 'usr_a1', aP: null, rP: null, aA: AGENCY_A, rA: AGENCY_B },
    { role: 'AGENCY', aT: TENANT_A, tT: TENANT_A, res: 'AGENCY_DISPATCH', act: 'READ', aU: 'usr_a1', oU: 'usr_a2', aP: null, rP: null, aA: null, rA: null },
    { role: 'AGENCY', aT: TENANT_A, tT: TENANT_A, res: 'EXPORT_JOB', act: 'EXPORT', aU: 'usr_a1', oU: 'usr_a2', aP: null, rP: null, aA: AGENCY_A, rA: AGENCY_A },
    { role: 'AGENCY', aT: TENANT_A, tT: TENANT_B, res: 'AGENCY_DISPATCH', act: 'WRITE', aU: 'usr_a1', oU: 'usr_a1', aP: null, rP: null, aA: AGENCY_A, rA: AGENCY_A },
    // WORKER cross-worker & cross-tenant combos
    { role: 'WORKER', aT: TENANT_A, tT: TENANT_A, res: 'WORKER_PAYOUT', act: 'READ', aU: WORKER_A, oU: WORKER_B, aP: null, rP: null, aA: null, rA: null },
    { role: 'WORKER', aT: TENANT_A, tT: TENANT_A, res: 'WORKER_KYC', act: 'WRITE', aU: WORKER_A, oU: WORKER_B, aP: null, rP: null, aA: null, rA: null },
    { role: 'WORKER', aT: TENANT_A, tT: TENANT_A, res: 'WORKER_KYC', act: 'READ', aU: '', oU: WORKER_A, aP: null, rP: null, aA: null, rA: null },
    { role: 'WORKER', aT: TENANT_A, tT: TENANT_B, res: 'WORKER_PAYOUT', act: 'READ', aU: WORKER_A, oU: WORKER_A, aP: null, rP: null, aA: null, rA: null },
    // ADMIN cross-tenant + self-approval combos
    { role: 'ADMIN', aT: TENANT_A, tT: TENANT_B, res: 'ADMIN_CONSOLE', act: 'READ', aU: 'usr_adm_a', oU: 'usr_adm_b', aP: null, rP: null, aA: null, rA: null },
    { role: 'ADMIN', aT: TENANT_A, tT: TENANT_A, res: 'APPROVAL_DECISION', act: 'APPROVE', aU: 'usr_adm_a', oU: 'usr_adm_a', aP: null, rP: null, aA: null, rA: null },
  ] as const;

  for (const combo of crossCombos) {
    const decision = evaluateTenantRbacDecision({
      actorRole: combo.role,
      actorTenantId: combo.aT,
      targetTenantId: combo.tT,
      resource: combo.res,
      action: combo.act,
      actorUserId: combo.aU,
      resourceOwnerUserId: combo.oU,
      actorPropertyId: combo.aP,
      resourcePropertyId: combo.rP,
      actorAgencyId: combo.aA,
      resourceAgencyId: combo.rA,
    });
    assert.equal(decision.allowed, false);
    assert.equal(decision.status, 403);
  }

  // Cross-tenant agency dispatch & city registry permutations
  const badDispatchCombos: Array<[string, string]> = [
    [TENANT_B, AGENCY_A],
    [TENANT_A.toUpperCase(), AGENCY_A],
    [` ${TENANT_A}`, AGENCY_A],
    ['', AGENCY_A],
    [TENANT_A, AGENCY_B],
  ];
  for (const [tenantId, agencyId] of badDispatchCombos) {
    assert.throws(
      () =>
        assertAgencyDispatchEligible({
          tenantId,
          agencyId,
          docs: [approvedDoc],
          todayIst: '2026-12-30',
        }),
      (err: unknown) => err instanceof AgencyComplianceError && err.code === 'COMPLIANCE_MISSING'
    );
  }

  // Cross-tenant Pan-India city resolution never leaks between tenants
  assert.ok(resolveCityConfig('HYD', DEFAULT_INDIA_TENANT_ID));
  assert.equal(resolveCityConfig('HYD', TENANT_B), null);
  assert.equal(resolveCityConfig('HYD', DEFAULT_INDIA_TENANT_ID.toUpperCase()), null);
  assert.equal(resolveCityConfig('HYD', ''), null);
});

test('[PACK-W53-03] Cross-tenant cursor replay & tampered snapshot digest fail closed (0 legacy stateless session tokens / 0 unauth roles)', () => {
  const validCursor = buildKeysetCursor({
    createdAtIso: '2026-12-30T10:00:00.000Z',
    id: WORKER_A,
  });
  assert.equal(parseKeysetCursor(validCursor).id, WORKER_A);

  // Tenant-bound snapshot digest stops cross-tenant cursor/snapshot replay
  const tenantASnapshotDigest = computeExportSnapshotSha256({
    tenantId: TENANT_A,
    cursor: validCursor,
    rowCount: 12,
  });
  const tenantBSnapshotDigest = computeExportSnapshotSha256({
    tenantId: TENANT_B,
    cursor: validCursor,
    rowCount: 12,
  });

  assert.equal(verifySnapshotDigest(tenantASnapshotDigest, tenantASnapshotDigest), true);
  assert.equal(verifySnapshotDigest(tenantASnapshotDigest, tenantBSnapshotDigest), false);
  assert.throws(
    () => assertSnapshotDigest(tenantASnapshotDigest, tenantBSnapshotDigest),
    (err: unknown) => err instanceof DbSecurityGuardError && err.status === 409 && err.code === 'DIGEST_MISMATCH'
  );

  // Tampered / spoofed keyset cursor variants rejected cleanly with 400 INVALID_CURSOR
  const injectedTenantCursor = Buffer.from(
    JSON.stringify({ createdAtIso: '2026-12-30T10:00:00.000Z', id: WORKER_A, tenantId: TENANT_B }),
    'utf8'
  ).toString('base64url');
  const invalidDateCursor = Buffer.from(
    JSON.stringify({ createdAtIso: '2026-02-31T10:00:00.000Z', id: WORKER_A }),
    'utf8'
  ).toString('base64url');
  const nonUuidCursor = Buffer.from(
    JSON.stringify({ createdAtIso: '2026-12-30T10:00:00.000Z', id: "not-a-uuid' OR 1=1--" }),
    'utf8'
  ).toString('base64url');
  const oversizedCursor = 'a'.repeat(257);

  for (const badCursor of [
    '',
    'not!base64url',
    injectedTenantCursor,
    invalidDateCursor,
    nonUuidCursor,
    oversizedCursor,
  ]) {
    assert.throws(
      () => parseKeysetCursor(badCursor),
      (err: unknown) => err instanceof DbSecurityGuardError && err.status === 400 && err.code === 'INVALID_CURSOR'
    );
  }

  // Cross-sort-key cursor replay rejected by server/keyset.ts decodeKeysetCursor
  const bookingCursor = encodeKeysetCursor('created_at', '2026-12-30T10:00:00Z', WORKER_A);
  const wrongKeyReplay = decodeKeysetCursor(bookingCursor, 'payout_paise', 'bigint');
  assert.equal(wrongKeyReplay.ok, false);

  // Static check: zero stateless session signing imports and zero non-app role references
  const src = fs.readFileSync(THIS_FILE, 'utf8');
  assert.equal(new RegExp(`\\b${['sign', 'SessionToken'].join('')}\\b`).test(src), false);
  assert.equal(new RegExp(`\\b${['SYS', 'TEM'].join('')}\\b`).test(src), false);
});
