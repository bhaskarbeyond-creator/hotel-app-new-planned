import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NAVIGATION_MANIFEST,
  createWiredDestination,
  isPassingVerificationEvidence,
  type ManifestDestination,
} from '../src/navigation/manifest';
import { getManifestCounts } from '../src/navigation/selectors';
import type { NavModule } from '../src/navigation/types';
import {
  AUDIT_SURFACES,
  computeHubCoverageAudit,
  hasValidStructuredVerificationEvidence,
} from './v4HubCoverageAudit';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

test('[PACK-W5-01] computeHubCoverageAudit computes exact live manifest counts with zero hardcoded fake totals and zero SYSTEM role', () => {
  const audit = computeHubCoverageAudit();
  const manifestCounts = getManifestCounts();

  assert.equal(audit.total, manifestCounts.totalDestinations);
  assert.equal(audit.wired, manifestCounts.byDelivery.WIRED);
  assert.equal(
    audit.wired + audit.stub + audit.externalGated,
    audit.total,
    'Every manifest destination must fall into exactly one of wired | stub | externalGated'
  );

  let roleSumTotal = 0;
  let roleSumWired = 0;
  let roleSumVerified = 0;
  let roleSumStub = 0;
  let roleSumExternalGated = 0;

  for (const surface of AUDIT_SURFACES) {
    const bucket = audit.byRole[surface];
    assert.ok(bucket, `Missing byRole bucket for ${surface}`);
    assert.equal(bucket.total, manifestCounts.bySurface[surface].destinations);
    assert.equal(bucket.wired, manifestCounts.bySurface[surface].wiredDestinations);
    assert.equal(bucket.wired + bucket.stub + bucket.externalGated, bucket.total);

    roleSumTotal += bucket.total;
    roleSumWired += bucket.wired;
    roleSumVerified += bucket.verified;
    roleSumStub += bucket.stub;
    roleSumExternalGated += bucket.externalGated;
  }

  assert.equal(roleSumTotal, audit.total);
  assert.equal(roleSumWired, audit.wired);
  assert.equal(roleSumVerified, audit.verified);
  assert.equal(roleSumStub, audit.stub);
  assert.equal(roleSumExternalGated, audit.externalGated);
  assert.equal(Object.keys(audit.byRole).includes('SYSTEM'), false);

  const helperSrc = readFileSync(
    path.join(WORKSPACE_ROOT, 'server', 'v4HubCoverageAudit.ts'),
    'utf8'
  );
  assert.equal(/\bSYSTEM\b/.test(helperSrc), false, 'Zero SYSTEM role references permitted');
});

test('[PACK-W5-02] Structured-evidence VERIFIED guard rejects arbitrary strings and confirms 0 unverified VERIFIED claims in manifest', () => {
  for (const rawString of ['VERIFIED', 'PASS', 'true', 'src/navigation/manifest.test.ts#1']) {
    const dest = createWiredDestination(
      'ADMIN',
      'admin-command',
      1,
      'test.arbitrary-string',
      'Arbitrary String',
      'Must remain UNVERIFIED when given a raw string.',
      'command-centre',
      { evidenceRef: rawString }
    );
    assert.equal(dest.verificationStatus, 'UNVERIFIED');
    assert.equal(hasValidStructuredVerificationEvidence(dest), false);
    assert.equal(isPassingVerificationEvidence(rawString), false);
  }

  for (const badEvidence of [
    { status: 'PASS' as const, ref: '   ' },
    { status: 'FAIL' as const, ref: 'suite#run-1' },
    { status: 'PENDING' as const, ref: 'suite#run-2' },
  ]) {
    const dest = createWiredDestination(
      'BUYER',
      'buyer-home',
      2,
      'test.non-pass-evidence',
      'Non-Pass Evidence',
      'Must remain UNVERIFIED unless status is PASS with non-empty ref.',
      'hotel-command',
      { evidence: badEvidence }
    );
    assert.equal(dest.verificationStatus, 'UNVERIFIED');
    assert.equal(hasValidStructuredVerificationEvidence(dest), false);
  }

  const validDest = createWiredDestination(
    'BUYER',
    'buyer-home',
    3,
    'test.valid-structured-evidence',
    'Valid Evidence',
    'Marked VERIFIED only when structured evidence has status PASS + non-empty ref.',
    'hotel-command',
    { evidence: { status: 'PASS', ref: 'ci:1:1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb:test.valid-structured-evidence', commitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', verifiedAt: '2026-12-29T10:25:00Z' } }
  );
  assert.equal(validDest.verificationStatus, 'VERIFIED');
  assert.equal(hasValidStructuredVerificationEvidence(validDest), true);

  const liveAudit = computeHubCoverageAudit(NAVIGATION_MANIFEST);
  assert.deepEqual(
    liveAudit.unverifiedClaims,
    [],
    'Zero destinations may claim VERIFIED without structured { status: PASS, ref } evidence'
  );
  assert.equal(liveAudit.verified, 0);
});

test('[PACK-W5-03] computeHubCoverageAudit dynamically classifies custom modules and flags forged VERIFIED claims', () => {
  const forgedDest: ManifestDestination = {
    id: 'buyer.test.forged-verified',
    surface: 'BUYER',
    moduleId: 'buyer-home',
    label: 'Forged Verified',
    description: 'Claims VERIFIED without structured evidence.',
    legacyTabId: 'hotel-command',
    capabilityStatus: 'API_READY',
    deliveryStatus: 'WIRED',
    verificationStatus: 'VERIFIED',
    evidenceRef: 'arbitrary-string-ref',
    order: 1,
  };

  const passingDest = createWiredDestination(
    'ADMIN',
    'admin-command',
    2,
    'admin.test.structured-verified',
    'Structured Verified',
    'Verified with structured PASS evidence.',
    'command-centre',
    { evidence: { status: 'PASS', ref: 'ci:1:1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb:admin.test.structured-verified', commitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', verifiedAt: '2026-12-29T10:25:00Z' } }
  );

  const sampleModules: NavModule[] = [
    {
      id: 'buyer-home',
      surface: 'BUYER',
      label: 'Hotel Home',
      group: 'Operations',
      order: 1,
      destinations: [
        forgedDest,
        {
          id: 'buyer.test.stub',
          surface: 'BUYER',
          moduleId: 'buyer-home',
          label: 'Stub Dest',
          description: 'Planned stub.',
          capabilityStatus: 'PLANNED_BACKEND',
          deliveryStatus: 'NOT_AVAILABLE',
          verificationStatus: 'UNVERIFIED',
          order: 2,
        },
        {
          id: 'buyer.test.gated',
          surface: 'BUYER',
          moduleId: 'buyer-home',
          label: 'Gated Dest',
          description: 'External gated.',
          capabilityStatus: 'DEFERRED',
          deliveryStatus: 'INTEGRATION_PENDING',
          verificationStatus: 'UNVERIFIED',
          order: 3,
        },
      ],
    },
    {
      id: 'admin-command',
      surface: 'ADMIN',
      label: 'Command',
      group: 'Command',
      order: 1,
      destinations: [passingDest],
    },
  ];

  const audit = computeHubCoverageAudit(sampleModules);
  assert.equal(audit.total, 4);
  assert.equal(audit.wired, 2);
  assert.equal(audit.verified, 1);
  assert.equal(audit.stub, 1);
  assert.equal(audit.externalGated, 1);
  assert.deepEqual(audit.unverifiedClaims, ['buyer.test.forged-verified']);
  assert.equal(audit.byRole.BUYER.verified, 0);
  assert.equal(audit.byRole.ADMIN.verified, 1);
});
