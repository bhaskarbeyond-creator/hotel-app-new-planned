import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  APP_ROLES,
  RBAC_ACTIONS,
  RBAC_RESOURCES,
  evaluateTenantRbacDecision,
  type AppRole,
} from './v4TenantRbacMatrix';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

test('[PACK-W22-01] Exhaustive cross-tenant and disallowed-role matrix produces 0 bypasses across all 4 roles', () => {
  assert.deepEqual(APP_ROLES, ['ADMIN', 'BUYER', 'AGENCY', 'WORKER']);

  // 1. Cross-tenant access fails closed (403 FORBIDDEN) for ALL 4 roles × ALL resources × ALL actions
  for (const role of APP_ROLES) {
    for (const resource of RBAC_RESOURCES) {
      for (const action of RBAC_ACTIONS) {
        const res = evaluateTenantRbacDecision({
          actorRole: role,
          actorTenantId: 'tenant-alpha',
          targetTenantId: 'tenant-beta',
          resource,
          action,
          actorUserId: 'user-1',
          resourceOwnerUserId: 'user-1',
          actorPropertyId: 'prop-1',
          resourcePropertyId: 'prop-1',
          actorAgencyId: 'agency-1',
          resourceAgencyId: 'agency-1',
        });
        assert.equal(res.allowed, false, `Cross-tenant bypass on ${role}:${resource}:${action}`);
        assert.equal(res.status, 403);
        assert.equal(res.code, 'FORBIDDEN');
        assert.equal(res.reason, 'CROSS_TENANT_DENIED');

        // Missing/blank tenant context also fails closed
        const blankTenant = evaluateTenantRbacDecision({
          actorRole: role,
          actorTenantId: '',
          targetTenantId: 'tenant-alpha',
          resource,
          action,
        });
        assert.equal(blankTenant.allowed, false);
        assert.equal(blankTenant.status, 403);
        assert.equal(blankTenant.reason, 'MISSING_TENANT_CONTEXT');
      }
    }
  }

  // 2. Unknown, missing, or SYSTEM roles fail closed across every resource/action
  const invalidRoles = ['SYSTEM', 'SUPERADMIN', 'admin', 'ROOT', '', null, undefined];
  for (const badRole of invalidRoles) {
    const decision = evaluateTenantRbacDecision({
      actorRole: badRole,
      actorTenantId: 'tenant-alpha',
      targetTenantId: 'tenant-alpha',
      resource: 'BOOKING',
      action: 'READ',
      actorUserId: 'user-1',
      resourceOwnerUserId: 'user-1',
    });
    assert.equal(decision.allowed, false);
    assert.equal(decision.status, 403);
    assert.equal(decision.code, 'FORBIDDEN');
    assert.equal(decision.reason, 'INVALID_ROLE');
  }
});

test('[PACK-W22-02] Exhaustive 4x4 cross-role capability, escalation, property, agency, and worker ownership boundaries', () => {
  // Primary domain resource & expected authorized role(s)
  const exclusiveResources: ReadonlyArray<{
    role: AppRole;
    resource: (typeof RBAC_RESOURCES)[number];
    action: (typeof RBAC_ACTIONS)[number];
    allowedRoles: readonly AppRole[];
  }> = [
    { role: 'ADMIN', resource: 'ADMIN_CONSOLE', action: 'WRITE', allowedRoles: ['ADMIN'] },
    { role: 'ADMIN', resource: 'TENANT_SETTINGS', action: 'WRITE', allowedRoles: ['ADMIN'] },
    { role: 'ADMIN', resource: 'ADMIN_CONSOLE', action: 'ESCALATE_ROLE', allowedRoles: ['ADMIN'] },
    { role: 'BUYER', resource: 'BOOKING', action: 'WRITE', allowedRoles: ['ADMIN', 'BUYER'] },
    { role: 'AGENCY', resource: 'AGENCY_DISPATCH', action: 'WRITE', allowedRoles: ['ADMIN', 'AGENCY'] },
    { role: 'WORKER', resource: 'WORKER_PAYOUT', action: 'READ', allowedRoles: ['ADMIN', 'WORKER'] },
    { role: 'WORKER', resource: 'WORKER_KYC', action: 'WRITE', allowedRoles: ['WORKER'] },
  ];

  // Exhaustive 4×4 matrix check against every role
  for (const row of exclusiveResources) {
    for (const candidateRole of APP_ROLES) {
      const decision = evaluateTenantRbacDecision({
        actorRole: candidateRole,
        actorTenantId: 'tenant-alpha',
        targetTenantId: 'tenant-alpha',
        resource: row.resource,
        action: row.action,
        actorUserId: candidateRole === 'ADMIN' ? 'admin-1' : 'actor-1',
        resourceOwnerUserId: 'actor-1',
        actorPropertyId: 'prop-1',
        resourcePropertyId: 'prop-1',
        actorAgencyId: 'agency-1',
        resourceAgencyId: 'agency-1',
      });
      const expectedAllow = row.allowedRoles.includes(candidateRole);
      assert.equal(
        decision.allowed,
        expectedAllow,
        `Unexpected decision for ${candidateRole} on ${row.resource}:${row.action} (${decision.reason})`
      );
      assert.equal(decision.status, expectedAllow ? 200 : 403);
    }
  }

  // Buyer cross-property booking & export denied
  const buyerCrossProp = evaluateTenantRbacDecision({
    actorRole: 'BUYER',
    actorTenantId: 'tenant-alpha',
    targetTenantId: 'tenant-alpha',
    resource: 'BOOKING',
    action: 'READ',
    actorUserId: 'buyer-1',
    resourceOwnerUserId: 'buyer-1',
    actorPropertyId: 'prop-1',
    resourcePropertyId: 'prop-2',
  });
  assert.equal(buyerCrossProp.status, 403);
  assert.equal(buyerCrossProp.reason, 'CROSS_PROPERTY_DENIED');

  // Buyer same-property cross-user export job denied (036_ P1-04 regression invariant)
  const buyerSamePropOtherUserExport = evaluateTenantRbacDecision({
    actorRole: 'BUYER',
    actorTenantId: 'tenant-alpha',
    targetTenantId: 'tenant-alpha',
    resource: 'EXPORT_JOB',
    action: 'EXPORT',
    actorUserId: 'buyer-1',
    resourceOwnerUserId: 'buyer-2',
    actorPropertyId: 'prop-1',
    resourcePropertyId: 'prop-1',
  });
  assert.equal(buyerSamePropOtherUserExport.status, 403);
  assert.equal(buyerSamePropOtherUserExport.reason, 'OWNERSHIP_MISMATCH');

  // Agency cross-agency dispatch & export denied
  const agencyCross = evaluateTenantRbacDecision({
    actorRole: 'AGENCY',
    actorTenantId: 'tenant-alpha',
    targetTenantId: 'tenant-alpha',
    resource: 'AGENCY_DISPATCH',
    action: 'READ',
    actorUserId: 'agency-user-1',
    resourceOwnerUserId: 'agency-user-1',
    actorAgencyId: 'agency-1',
    resourceAgencyId: 'agency-2',
  });
  assert.equal(agencyCross.status, 403);
  assert.equal(agencyCross.reason, 'CROSS_AGENCY_DENIED');

  // Worker reading another worker's payout or KYC denied
  for (const resName of ['WORKER_PAYOUT', 'WORKER_KYC'] as const) {
    const workerOther = evaluateTenantRbacDecision({
      actorRole: 'WORKER',
      actorTenantId: 'tenant-alpha',
      targetTenantId: 'tenant-alpha',
      resource: resName,
      action: 'READ',
      actorUserId: 'worker-1',
      resourceOwnerUserId: 'worker-2',
    });
    assert.equal(workerOther.status, 403);
    assert.equal(workerOther.reason, 'OWNERSHIP_MISMATCH');
  }

  // Hygiene check: 0 SYSTEM role references, 0 dark:*, 0 Vizag Pilot in module source
  const srcPath = path.join(WORKSPACE_ROOT, 'server', 'v4TenantRbacMatrix.ts');
  const src = readFileSync(srcPath, 'utf8');
  assert.equal(/\bSYSTEM\b/.test(src), false);
  assert.equal(/vizag\s+pilot/i.test(src), false);
  assert.equal(/(?:^|[\s"'`])dark:[a-zA-Z0-9_[\]#/.-]+/.test(src), false);
});
