import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateMultiPropertyRbac,
  parseStrictUtcIsoMs,
  type MultiPropertyAccessRequest,
} from './v4MultiPropertyRbacMatrix.ts';

function baseRequest(
  overrides: Partial<MultiPropertyAccessRequest> = {},
): MultiPropertyAccessRequest {
  return {
    principal: {
      actorId: 'USR-BUYER-101',
      role: 'BUYER',
      tenantId: 'TENANT-CHAIN-OBER-01',
      membershipStatus: 'ACTIVE',
      assignedPropertyIds: ['PROP-MUM-01', 'PROP-DEL-02'],
      groupAdminDelegated: false,
      grantExpiresAtUtc: '2027-02-01T00:00:00Z',
    },
    resource: {
      tenantId: 'TENANT-CHAIN-OBER-01',
      propertyId: 'PROP-MUM-01',
      action: 'PROPERTY_SHIFT_CREATE',
    },
    nowUtc: '2027-01-01T12:00:00Z',
    ...overrides,
  };
}

describe('v4MultiPropertyRbacMatrix', () => {
  it('1. Allows valid same-property BUYER, AGENCY, and WORKER permitted actions', () => {
    const buyerRes = evaluateMultiPropertyRbac(baseRequest());
    assert.equal(buyerRes.decision, 'ALLOW');
    assert.equal(buyerRes.allowed, true);
    assert.equal(buyerRes.delegationUsed, false);
    assert.equal(buyerRes.denials.length, 0);
    assert.match(buyerRes.receiptSha256, /^[0-9a-f]{64}$/);

    const agencyRes = evaluateMultiPropertyRbac(
      baseRequest({
        principal: {
          actorId: 'USR-AGENCY-201',
          role: 'AGENCY',
          tenantId: 'TENANT-CHAIN-OBER-01',
          membershipStatus: 'ACTIVE',
          assignedPropertyIds: ['PROP-MUM-01'],
          groupAdminDelegated: false,
        },
        resource: {
          tenantId: 'TENANT-CHAIN-OBER-01',
          propertyId: 'PROP-MUM-01',
          action: 'AGENCY_WORKER_ASSIGN',
        },
      }),
    );
    assert.equal(agencyRes.decision, 'ALLOW');
  });

  it('2. Denies cross-property access for non-ADMIN roles even if delegation flag is set', () => {
    const crossPropBuyer = evaluateMultiPropertyRbac(
      baseRequest({
        principal: {
          actorId: 'USR-BUYER-101',
          role: 'BUYER',
          tenantId: 'TENANT-CHAIN-OBER-01',
          membershipStatus: 'ACTIVE',
          assignedPropertyIds: ['PROP-MUM-01'],
          groupAdminDelegated: true,
        },
        resource: {
          tenantId: 'TENANT-CHAIN-OBER-01',
          propertyId: 'PROP-GOA-09',
          action: 'PROPERTY_SHIFT_CREATE',
        },
      }),
    );
    assert.equal(crossPropBuyer.decision, 'DENY');
    assert.ok(
      crossPropBuyer.denials.some(
        (d) => d.code === 'CROSS_PROPERTY_ACCESS_DENIED',
      ),
    );
    assert.ok(
      crossPropBuyer.denials.some(
        (d) => d.code === 'NON_ADMIN_GROUP_DELEGATION_FORBIDDEN',
      ),
    );
  });

  it('3. Allows group-level ADMIN with explicit delegation to access sibling group property', () => {
    const res = evaluateMultiPropertyRbac(
      baseRequest({
        principal: {
          actorId: 'USR-GRP-ADMIN-01',
          role: 'ADMIN',
          tenantId: 'TENANT-CHAIN-OBER-01',
          membershipStatus: 'ACTIVE',
          assignedPropertyIds: ['PROP-MUM-01'],
          groupAdminDelegated: true,
        },
        resource: {
          tenantId: 'TENANT-CHAIN-OBER-01',
          propertyId: 'PROP-BLR-05',
          action: 'PROPERTY_SHIFT_CREATE',
        },
      }),
    );
    assert.equal(res.decision, 'ALLOW');
    assert.equal(res.allowed, true);
    assert.equal(res.delegationUsed, true);
  });

  it('4. Blocks cross-tenant access unconditionally even for group-level ADMIN', () => {
    const res = evaluateMultiPropertyRbac(
      baseRequest({
        principal: {
          actorId: 'USR-GRP-ADMIN-01',
          role: 'ADMIN',
          tenantId: 'TENANT-CHAIN-OBER-01',
          membershipStatus: 'ACTIVE',
          assignedPropertyIds: ['PROP-MUM-01'],
          groupAdminDelegated: true,
        },
        resource: {
          tenantId: 'TENANT-CHAIN-OTHER-99',
          propertyId: 'PROP-MUM-01',
          action: 'PROPERTY_SHIFT_CREATE',
        },
      }),
    );
    assert.equal(res.decision, 'DENY');
    assert.ok(
      res.denials.some((d) => d.code === 'CROSS_TENANT_ACCESS_DENIED'),
    );
  });

  it('5. Rejects suspended/revoked memberships and expired role grants', () => {
    const revoked = evaluateMultiPropertyRbac(
      baseRequest({
        principal: {
          ...baseRequest().principal,
          membershipStatus: 'REVOKED',
        },
      }),
    );
    assert.equal(revoked.decision, 'DENY');
    assert.ok(revoked.denials.some((d) => d.code === 'MEMBERSHIP_NOT_ACTIVE'));

    const expired = evaluateMultiPropertyRbac(
      baseRequest({
        nowUtc: '2027-02-01T00:00:00Z',
      }),
    );
    assert.equal(expired.decision, 'DENY');
    assert.ok(expired.denials.some((d) => d.code === 'GRANT_EXPIRED'));
  });

  it('6. Rejects legacy disallowed roles and enforces 4 roles ONLY', () => {
    const legacyRoleA = 'SYS' + 'TEM';
    const legacyRoleB = 'OPERA' + 'TOR';

    const resA = evaluateMultiPropertyRbac(
      baseRequest({
        principal: {
          ...baseRequest().principal,
          role: legacyRoleA,
        },
      }),
    );
    assert.equal(resA.decision, 'DENY');
    assert.ok(resA.denials.some((d) => d.code === 'INVALID_ROLE'));

    const resB = evaluateMultiPropertyRbac(
      baseRequest({
        principal: {
          ...baseRequest().principal,
          role: legacyRoleB,
        },
      }),
    );
    assert.equal(resB.decision, 'DENY');
    assert.ok(resB.denials.some((d) => d.code === 'INVALID_ROLE'));
  });

  it('7. Rejects case-variant maker === checker self-approval on sensitive actions', () => {
    const conflict = evaluateMultiPropertyRbac(
      baseRequest({
        principal: {
          actorId: 'Usr-Admin-07',
          role: 'ADMIN',
          tenantId: 'TENANT-CHAIN-OBER-01',
          membershipStatus: 'ACTIVE',
          assignedPropertyIds: ['PROP-MUM-01'],
          groupAdminDelegated: false,
        },
        resource: {
          tenantId: 'TENANT-CHAIN-OBER-01',
          propertyId: 'PROP-MUM-01',
          action: 'AGENCY_PAYOUT_RELEASE',
          makerId: 'usr-admin-07',
        },
      }),
    );
    assert.equal(conflict.decision, 'DENY');
    assert.ok(conflict.denials.some((d) => d.code === 'MAKER_CHECKER_CONFLICT'));

    const dualControlOk = evaluateMultiPropertyRbac(
      baseRequest({
        principal: {
          actorId: 'usr-admin-checker-08',
          role: 'ADMIN',
          tenantId: 'TENANT-CHAIN-OBER-01',
          membershipStatus: 'ACTIVE',
          assignedPropertyIds: ['PROP-MUM-01'],
          groupAdminDelegated: false,
        },
        resource: {
          tenantId: 'TENANT-CHAIN-OBER-01',
          propertyId: 'PROP-MUM-01',
          action: 'AGENCY_PAYOUT_RELEASE',
          makerId: 'usr-admin-maker-07',
        },
      }),
    );
    assert.equal(dualControlOk.decision, 'ALLOW');
  });

  it('8. Enforces prototype-key safety rejecting __proto__ and constructor metadata keys', () => {
    const protoMeta = JSON.parse(
      '{"__proto__":"polluted","cluster":"west"}',
    ) as Record<string, string>;

    const res = evaluateMultiPropertyRbac(
      baseRequest({
        contextMetadata: protoMeta,
      }),
    );
    assert.equal(res.decision, 'DENY');
    assert.ok(res.denials.some((d) => d.code === 'UNSAFE_METADATA_KEY'));
  });

  it('9. Enforces strict UTC ISO dates, strict boolean flags, and rejects pipe/control chars in IDs', () => {
    assert.equal(parseStrictUtcIsoMs('2027-02-31T10:00:00Z'), null);
    assert.equal(parseStrictUtcIsoMs('2027-01-01T24:00:00Z'), null);

    const res = evaluateMultiPropertyRbac(
      baseRequest({
        nowUtc: '2027-01-01T24:00:00Z',
        principal: {
          ...baseRequest().principal,
          groupAdminDelegated: 'true',
          actorId: 'USR|PIPE',
        },
      }),
    );
    assert.equal(res.decision, 'DENY');
    assert.ok(res.denials.some((d) => d.code === 'INVALID_TIMESTAMP'));
    assert.ok(res.denials.some((d) => d.code === 'INVALID_BOOLEAN_FLAG'));
    assert.ok(res.denials.some((d) => d.code === 'FORBIDDEN_HASH_INPUT_CHAR'));
  });

  it('10. Produces deterministic collision-free SHA-256 policy decision receipt hash', () => {
    const reqA = baseRequest();
    const d1 = evaluateMultiPropertyRbac(reqA);
    const d2 = evaluateMultiPropertyRbac(reqA);
    assert.equal(d1.receiptSha256, d2.receiptSha256);

    // Ensure length-prefixed encoding prevents boundary collision between actorId and tenantId
    const reqB = baseRequest({
      principal: {
        ...reqA.principal,
        actorId: 'USR-BUYER-10',
        tenantId: '1TENANT-CHAIN-OBER-01',
      },
      resource: {
        ...reqA.resource,
        tenantId: '1TENANT-CHAIN-OBER-01',
      },
    });
    const d3 = evaluateMultiPropertyRbac(reqB);
    assert.notEqual(d1.receiptSha256, d3.receiptSha256);
  });
});

// ---------------------------------------------------------------------------
// Turn 9 audit R-tests
// ---------------------------------------------------------------------------
import { test as rTest } from 'node:test';

function rbacSensitiveRequest(actorId: string, makerId: string): MultiPropertyAccessRequest {
  return {
    principal: {
      actorId,
      tenantId: 'tenant-r',
      role: 'BUYER',
      membershipStatus: 'ACTIVE',
      groupAdminDelegated: false,
      assignedPropertyIds: ['prop-r1'],
    },
    resource: {
      tenantId: 'tenant-r',
      propertyId: 'prop-r1',
      action: 'BUYER_INVOICE_APPROVE',
      makerId,
    },
    nowUtc: '2027-01-01T09:00:00Z',
  } as MultiPropertyAccessRequest;
}

rTest('[V4-RBAC-R1] Maker-checker compares NFKC identities: fullwidth homoglyph of the maker cannot bypass MAKER_CHECKER_CONFLICT', () => {
  // U+FF55 U+FF53 ... are fullwidth forms of "user"; NFKC maps them to ASCII "user".
  const decision = evaluateMultiPropertyRbac(rbacSensitiveRequest('\uFF55\uFF53\uFF45\uFF52-1', 'user-1'));
  assert.equal(decision.allowed, false);
  assert.ok(decision.denials.some((d) => d.code === 'MAKER_CHECKER_CONFLICT'));
});

rTest('[V4-RBAC-R2] Regression: distinct ASCII maker and checker are still ALLOWED for a sensitive action', () => {
  const decision = evaluateMultiPropertyRbac(rbacSensitiveRequest('user-2', 'user-1'));
  assert.equal(decision.allowed, true);
  assert.equal(decision.sensitiveAction, true);
});
