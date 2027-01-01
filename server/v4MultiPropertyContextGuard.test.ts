import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MultiPropertyScopeError,
  assertMultiPropertyContext,
  buildScopedPropertySqlFilter,
  evaluateMultiPropertyContext,
  extractRequestedPropertyId,
  normalizeStrictUuid,
  type MultiPropertyActorContext,
} from './v4MultiPropertyContextGuard';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

const PROP_A1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const PROP_A2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const PROP_A3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const PROP_B1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

const USER_GM_A = '33333333-3333-4333-8333-333333333331';
const USER_ADMIN_A = '33333333-3333-4333-8333-333333333332';
const RESOURCE_1 = '44444444-4444-4444-8444-444444444441';

const CHAIN_GM_ACTOR: MultiPropertyActorContext = {
  userId: USER_GM_A,
  role: 'BUYER',
  tenantId: TENANT_A,
  sessionActive: true,
  authorizedPropertyIds: [PROP_A1, PROP_A2],
};

test('[MULTI-PROP-01] Module is pure zero-dependency TypeScript with no external imports or Number() on paise', () => {
  const src = fs.readFileSync(
    path.join(path.resolve(import.meta.dirname, '..'), 'server', 'v4MultiPropertyContextGuard.ts'),
    'utf8'
  );
  assert.equal(/^\s*import\s/m.test(src), false);
  assert.equal(/\brequire\s*\(/.test(src), false);
  assert.equal(/\bNumber\s*\([^)]*paise/i.test(src), false);
});

test('[MULTI-PROP-02] Multi-property hotel-group GM is allowed within explicit authorizedPropertyIds subset and denied on sibling property', () => {
  const resProp1 = evaluateMultiPropertyContext({
    actor: CHAIN_GM_ACTOR,
    request: { queryPropertyId: PROP_A1.toUpperCase() },
    resource: { resourceId: RESOURCE_1, tenantId: TENANT_A, propertyId: PROP_A1 },
  });
  assert.equal(resProp1.ok, true);
  if (resProp1.ok) {
    assert.equal(resProp1.httpStatus, 200);
    assert.equal(resProp1.tenantId, TENANT_A);
    assert.equal(resProp1.propertyId, PROP_A1);
    assert.deepEqual(resProp1.authorizedPropertyIds, [PROP_A1, PROP_A2]);
  }

  const resProp2 = evaluateMultiPropertyContext({
    actor: CHAIN_GM_ACTOR,
    request: { headers: { 'X-Property-Id': PROP_A2 } },
    resource: { resourceId: RESOURCE_1, tenantId: TENANT_A, propertyId: PROP_A2 },
  });
  assert.equal(resProp2.ok, true);
  if (resProp2.ok) {
    assert.equal(resProp2.propertyId, PROP_A2);
  }

  // Sibling property A3 in SAME tenant not delegated to this GM -> denied with 403 PROPERTY_SCOPE_DENIED
  const deniedSibling = evaluateMultiPropertyContext({
    actor: CHAIN_GM_ACTOR,
    request: { queryPropertyId: PROP_A3 },
    resource: { resourceId: RESOURCE_1, tenantId: TENANT_A, propertyId: PROP_A3 },
  });
  assert.equal(deniedSibling.ok, false);
  if (!deniedSibling.ok) {
    assert.equal(deniedSibling.httpStatus, 403);
    assert.equal(deniedSibling.code, 'PROPERTY_SCOPE_DENIED');
    assert.equal(deniedSibling.message.includes(PROP_A3), false);
  }
});

test('[MULTI-PROP-03] Cross-tenant access fails closed with 404 (and zero cross-tenant leakage) even for ADMIN', () => {
  const tenantWideAdmin: MultiPropertyActorContext = {
    userId: USER_ADMIN_A,
    role: 'ADMIN',
    tenantId: TENANT_A,
    sessionActive: true,
    authorizedPropertyIds: [],
    tenantWideAdmin: true,
  };

  const crossTenantRes = evaluateMultiPropertyContext({
    actor: tenantWideAdmin,
    request: { explicitPropertyId: PROP_B1 },
    resource: { resourceId: RESOURCE_1, tenantId: TENANT_B, propertyId: PROP_B1 },
  });
  assert.equal(crossTenantRes.ok, false);
  if (!crossTenantRes.ok) {
    assert.equal(crossTenantRes.httpStatus, 404);
    assert.equal(crossTenantRes.code, 'RESOURCE_NOT_FOUND');
    assert.equal(crossTenantRes.message.includes(TENANT_B), false);
    assert.equal(crossTenantRes.message.includes(PROP_B1), false);
  }

  // Same-tenant ADMIN with explicit property subset is also bounded strictly to its subset
  const scopedAdmin: MultiPropertyActorContext = {
    userId: USER_ADMIN_A,
    role: 'ADMIN',
    tenantId: TENANT_A,
    sessionActive: true,
    authorizedPropertyIds: [PROP_A1],
  };
  const adminOutOfScope = evaluateMultiPropertyContext({
    actor: scopedAdmin,
    request: { explicitPropertyId: PROP_A2 },
  });
  assert.equal(adminOutOfScope.ok, false);
  if (!adminOutOfScope.ok) {
    assert.equal(adminOutOfScope.httpStatus, 403);
    assert.equal(adminOutOfScope.code, 'PROPERTY_SCOPE_DENIED');
  }
});

test('[MULTI-PROP-04] Rejects forged header spoofing, conflicting header/query/body IDs, and comma smuggling', () => {
  // Forged x-property-id header targeting unauthorized property
  const forgedHeader = evaluateMultiPropertyContext({
    actor: CHAIN_GM_ACTOR,
    request: { headers: { 'x-property-id': PROP_A3 } },
  });
  assert.equal(forgedHeader.ok, false);
  if (!forgedHeader.ok) {
    assert.equal(forgedHeader.httpStatus, 403);
    assert.equal(forgedHeader.code, 'PROPERTY_SCOPE_DENIED');
  }

  // Header != Query mismatch -> 403 PROPERTY_HEADER_CONFLICT
  const conflict = evaluateMultiPropertyContext({
    actor: CHAIN_GM_ACTOR,
    request: {
      headers: { 'x-property-id': PROP_A1 },
      queryPropertyId: PROP_A2,
    },
  });
  assert.equal(conflict.ok, false);
  if (!conflict.ok) {
    assert.equal(conflict.httpStatus, 403);
    assert.equal(conflict.code, 'PROPERTY_HEADER_CONFLICT');
  }

  // Duplicate array header values -> 403 PROPERTY_HEADER_CONFLICT
  const multiHeader = evaluateMultiPropertyContext({
    actor: CHAIN_GM_ACTOR,
    request: {
      headers: { 'x-property-id': [PROP_A1, PROP_A2] },
    },
  });
  assert.equal(multiHeader.ok, false);
  if (!multiHeader.ok) {
    assert.equal(multiHeader.httpStatus, 403);
    assert.equal(multiHeader.code, 'PROPERTY_HEADER_CONFLICT');
  }

  // Comma-delimited smuggling -> 403 PROPERTY_HEADER_CONFLICT
  const commaSmuggle = extractRequestedPropertyId({
    headers: { 'x-atithi-property-id': `${PROP_A1},${PROP_A2}` },
  });
  assert.equal(commaSmuggle.ok, false);
  if (!commaSmuggle.ok) {
    assert.equal(commaSmuggle.httpStatus, 403);
    assert.equal(commaSmuggle.code, 'PROPERTY_HEADER_CONFLICT');
  }
});

test('[MULTI-PROP-05] Cross-property IDOR returns 404 when caller supplies authorized property A for a resource in property B', () => {
  const idor = evaluateMultiPropertyContext({
    actor: CHAIN_GM_ACTOR,
    request: { queryPropertyId: PROP_A1 },
    resource: { resourceId: RESOURCE_1, tenantId: TENANT_A, propertyId: PROP_A2 },
  });
  assert.equal(idor.ok, false);
  if (!idor.ok) {
    assert.equal(idor.httpStatus, 404);
    assert.equal(idor.code, 'RESOURCE_NOT_FOUND');
    assert.equal(idor.message.includes(PROP_A2), false);
  }

  // Also test 403 mode if caller opts into explicit PROPERTY_SCOPE_DENIED on IDOR
  const idor403 = evaluateMultiPropertyContext({
    actor: CHAIN_GM_ACTOR,
    request: { queryPropertyId: PROP_A1 },
    resource: { resourceId: RESOURCE_1, tenantId: TENANT_A, propertyId: PROP_A3 },
    idorStatusMode: '403',
  });
  assert.equal(idor403.ok, false);
  if (!idor403.ok) {
    assert.equal(idor403.httpStatus, 403);
    assert.equal(idor403.code, 'PROPERTY_SCOPE_DENIED');
  }
});

test('[MULTI-PROP-06] Missing property context, empty authorizedPropertyIds, inactive session, and SYSTEM role all fail closed', () => {
  const missingReqProp = evaluateMultiPropertyContext({
    actor: CHAIN_GM_ACTOR,
    request: {},
  });
  assert.equal(missingReqProp.ok, false);
  if (!missingReqProp.ok) {
    assert.equal(missingReqProp.httpStatus, 400);
    assert.equal(missingReqProp.code, 'PROPERTY_CONTEXT_MISSING');
  }

  const emptyAllowed = evaluateMultiPropertyContext({
    actor: { ...CHAIN_GM_ACTOR, authorizedPropertyIds: [] },
    request: { explicitPropertyId: PROP_A1 },
  });
  assert.equal(emptyAllowed.ok, false);
  if (!emptyAllowed.ok) {
    assert.equal(emptyAllowed.httpStatus, 403);
    assert.equal(emptyAllowed.code, 'PROPERTY_SCOPE_DENIED');
  }

  const systemRole = evaluateMultiPropertyContext({
    actor: { ...CHAIN_GM_ACTOR, role: 'SYSTEM' },
    request: { explicitPropertyId: PROP_A1 },
  });
  assert.equal(systemRole.ok, false);
  if (!systemRole.ok) {
    assert.equal(systemRole.httpStatus, 403);
    assert.equal(systemRole.code, 'UNAUTHORIZED_ROLE');
  }

  const inactive = evaluateMultiPropertyContext({
    actor: { ...CHAIN_GM_ACTOR, sessionActive: false },
    request: { explicitPropertyId: PROP_A1 },
  });
  assert.equal(inactive.ok, false);
  if (!inactive.ok) {
    assert.equal(inactive.httpStatus, 401);
    assert.equal(inactive.code, 'UNAUTHENTICATED');
  }

  assert.throws(
    () =>
      assertMultiPropertyContext({
        actor: CHAIN_GM_ACTOR,
        request: { queryPropertyId: 'not-a-uuid' },
      }),
    (err: unknown) =>
      err instanceof MultiPropertyScopeError &&
      err.httpStatus === 400 &&
      err.code === 'INVALID_PROPERTY_ID'
  );
  assert.equal(normalizeStrictUuid('bad'), null);
});

test('[MULTI-PROP-07] Parameterized SQL filter builder enforces strict tenant + property array bindings', () => {
  const filterAll = buildScopedPropertySqlFilter(CHAIN_GM_ACTOR, null, 'b');
  assert.equal(filterAll.sqlPredicate, 'b.tenant_id = $1::uuid AND b.property_id = ANY($2::uuid[])');
  assert.deepEqual(filterAll.params, [TENANT_A, [PROP_A1, PROP_A2]]);

  const filterOne = buildScopedPropertySqlFilter(CHAIN_GM_ACTOR, PROP_A2, 'b');
  assert.deepEqual(filterOne.params, [TENANT_A, [PROP_A2]]);

  assert.throws(
    () => buildScopedPropertySqlFilter(CHAIN_GM_ACTOR, PROP_A3, 'b'),
    (err: unknown) =>
      err instanceof MultiPropertyScopeError &&
      err.httpStatus === 403 &&
      err.code === 'PROPERTY_SCOPE_DENIED'
  );
});
