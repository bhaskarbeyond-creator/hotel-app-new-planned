import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LocaleDraftPreserver,
  type SaveDraftInput,
} from './v4LocaleDraftPreserver.ts';

function baseSave(
  overrides: Partial<SaveDraftInput> = {},
): SaveDraftInput {
  return {
    tenantId: 'TENANT-HOTEL-MUM-01',
    userId: 'USR-BUYER-402',
    role: 'BUYER',
    routeId: '/buyer/shifts/create',
    formId: 'shift-requisition-form',
    locale: 'en',
    dirty: true,
    nowUtc: '2027-01-01T10:00:00Z',
    ttlMs: 20 * 60 * 1000,
    fields: {
      shiftTitle: 'Banquet Stewards Evening Batch',
      cityCode: 'MUM',
      headcount: 18,
      mealIncluded: true,
    },
    ...overrides,
  };
}

describe('v4LocaleDraftPreserver', () => {
  it('1. Saves and restores unsaved form draft cleanly across en -> te -> hi -> ta -> kn switches', () => {
    const store = new LocaleDraftPreserver();
    const saved = store.saveDraft(baseSave({ locale: 'en' }));
    assert.equal(saved.ok, true);
    assert.equal(saved.snapshot?.version, 1);

    for (const loc of ['te', 'hi', 'ta', 'kn'] as const) {
      const restored = store.restoreDraft({
        tenantId: 'TENANT-HOTEL-MUM-01',
        userId: 'USR-BUYER-402',
        role: 'BUYER',
        routeId: '/buyer/shifts/create',
        formId: 'shift-requisition-form',
        targetLocale: loc,
        nowUtc: '2027-01-01T10:05:00Z',
      });
      assert.equal(restored.found, true);
      assert.equal(restored.snapshot?.savedInLocale, 'en');
      assert.equal(restored.snapshot?.restoredInLocale, loc);
      assert.equal(
        restored.snapshot?.fields.shiftTitle,
        'Banquet Stewards Evening Batch',
      );
      assert.equal(restored.snapshot?.fields.headcount, 18);
    }
  });

  it('2. Strips blocked PII and secret keys fail-closed and rejects payloads left empty', () => {
    const store = new LocaleDraftPreserver();
    const fakePan = 'ABCDE' + '1234' + 'F';
    const fakeJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NSJ9', 'sig99887766'].join('.');

    const saved = store.saveDraft(
      baseSave({
        fields: {
          shiftTitle: 'Kitchen Prep Shift',
          aadhaarNumber: '4321 8765 1098',
          panCard: fakePan,
          otpCode: '482910',
          bankAccountNumber: '001122334455',
          upiVpa: 'sample@upi',
          rawToken: fakeJwt,
          notes: `Check ref ${fakePan}`,
        },
      }),
    );

    assert.equal(saved.ok, true);
    assert.equal(saved.blockedKeysStripped.length, 7);
    assert.equal(saved.snapshot?.fields.shiftTitle, 'Kitchen Prep Shift');
    assert.equal(
      Object.hasOwn(saved.snapshot!.fields, 'aadhaarNumber'),
      false,
    );
    assert.equal(Object.hasOwn(saved.snapshot!.fields, 'panCard'), false);
    assert.equal(Object.hasOwn(saved.snapshot!.fields, 'otpCode'), false);
    assert.equal(
      Object.hasOwn(saved.snapshot!.fields, 'bankAccountNumber'),
      false,
    );
    assert.equal(Object.hasOwn(saved.snapshot!.fields, 'notes'), false);

    const onlyPii = store.saveDraft(
      baseSave({
        formId: 'kyc-form',
        fields: { aadhaar: '1111 2222 3333', passwordSecret: 'xyz12345' },
      }),
    );
    assert.equal(onlyPii.ok, false);
    assert.equal(onlyPii.code, 'EMPTY_AFTER_PII_STRIP');
  });

  it('3. Enforces strict cross-tenant and cross-user isolation', () => {
    const store = new LocaleDraftPreserver();
    const res = store.saveDraft(baseSave());
    assert.equal(res.ok, true);

    const otherTenant = store.restoreDraft({
      tenantId: 'TENANT-HOTEL-DEL-99',
      userId: 'USR-BUYER-402',
      role: 'BUYER',
      routeId: '/buyer/shifts/create',
      formId: 'shift-requisition-form',
      targetLocale: 'hi',
      nowUtc: '2027-01-01T10:02:00Z',
    });
    assert.equal(otherTenant.found, false);
    assert.equal(otherTenant.code, 'NOT_FOUND');

    const otherUser = store.restoreDraft({
      tenantId: 'TENANT-HOTEL-MUM-01',
      userId: 'USR-BUYER-999',
      role: 'BUYER',
      routeId: '/buyer/shifts/create',
      formId: 'shift-requisition-form',
      targetLocale: 'hi',
      nowUtc: '2027-01-01T10:02:00Z',
    });
    assert.equal(otherUser.found, false);
    assert.equal(otherUser.code, 'NOT_FOUND');
  });

  it('4. Evicts drafts strictly upon TTL expiry and rejects TTL > 30m', () => {
    const store = new LocaleDraftPreserver();
    const badTtl = store.saveDraft(baseSave({ ttlMs: 31 * 60 * 1000 }));
    assert.equal(badTtl.ok, false);
    assert.equal(badTtl.code, 'INVALID_TTL');

    const okSave = store.saveDraft(baseSave({ ttlMs: 5 * 60 * 1000 }));
    assert.equal(okSave.ok, true);
    assert.equal(store.size(), 1);

    const expiredRestore = store.restoreDraft({
      tenantId: 'TENANT-HOTEL-MUM-01',
      userId: 'USR-BUYER-402',
      role: 'BUYER',
      routeId: '/buyer/shifts/create',
      formId: 'shift-requisition-form',
      targetLocale: 'te',
      nowUtc: '2027-01-01T10:05:00Z',
    });
    assert.equal(expiredRestore.found, false);
    assert.equal(expiredRestore.code, 'EXPIRED');
    assert.equal(store.size(), 0);
  });

  it('5. Detects optimistic version mismatch conflicts on concurrent updates', () => {
    const store = new LocaleDraftPreserver();
    const v1 = store.saveDraft(baseSave({ expectedVersion: 0 }));
    assert.equal(v1.ok, true);
    assert.equal(v1.snapshot?.version, 1);

    const conflict = store.saveDraft(
      baseSave({
        expectedVersion: 0,
        fields: { headcount: 25 },
      }),
    );
    assert.equal(conflict.ok, false);
    assert.equal(conflict.code, 'VERSION_CONFLICT');

    const v2 = store.saveDraft(
      baseSave({
        expectedVersion: 1,
        locale: 'hi',
        fields: { headcount: 25 },
      }),
    );
    assert.equal(v2.ok, true);
    assert.equal(v2.snapshot?.version, 2);
    assert.equal(v2.snapshot?.fields.headcount, 25);
    assert.equal(
      v2.snapshot?.fields.shiftTitle,
      'Banquet Stewards Evening Batch',
    );
  });

  it('6. Clears drafts cleanly on explicit submit and principal logout/tenant switch', () => {
    const store = new LocaleDraftPreserver();
    store.saveDraft(baseSave({ formId: 'form-a' }));
    store.saveDraft(baseSave({ formId: 'form-b' }));
    store.saveDraft(baseSave({ userId: 'USR-ADMIN-100', role: 'ADMIN', formId: 'form-c' }));
    assert.equal(store.size(), 3);

    const clearedOne = store.clearDraft({
      tenantId: 'TENANT-HOTEL-MUM-01',
      userId: 'USR-BUYER-402',
      role: 'BUYER',
      routeId: '/buyer/shifts/create',
      formId: 'form-a',
    });
    assert.equal(clearedOne, true);
    assert.equal(store.size(), 2);

    const clearedUser = store.clearPrincipalDrafts({
      tenantId: 'TENANT-HOTEL-MUM-01',
      userId: 'USR-BUYER-402',
    });
    assert.equal(clearedUser, 1);
    assert.equal(store.size(), 1);
  });

  it('7. Enforces prototype-key safety rejecting __proto__ and constructor keys', () => {
    const store = new LocaleDraftPreserver();
    const protoFields = JSON.parse(
      '{"__proto__":"polluted","shiftTitle":"Safe"}',
    ) as Record<string, unknown>;

    const resProto = store.saveDraft(baseSave({ fields: protoFields }));
    assert.equal(resProto.ok, false);
    assert.equal(resProto.code, 'UNSAFE_PROTOTYPE_KEY');

    const resConstructor = store.saveDraft(
      baseSave({
        fields: { constructor: 'bad', shiftTitle: 'Safe' },
      }),
    );
    assert.equal(resConstructor.ok, false);
    assert.equal(resConstructor.code, 'UNSAFE_PROTOTYPE_KEY');
  });

  it('8. Rejects non-object/malformed inputs, non-boolean dirty flags, impossible UTC dates, and disallowed roles', () => {
    const store = new LocaleDraftPreserver();

    const nonBool = store.saveDraft(baseSave({ dirty: 'true' }));
    assert.equal(nonBool.ok, false);
    assert.equal(nonBool.code, 'INVALID_BOOLEAN_FLAG');

    const badDate = store.saveDraft(baseSave({ nowUtc: '2027-02-31T10:00:00Z' }));
    assert.equal(badDate.ok, false);
    assert.equal(badDate.code, 'INVALID_TIMESTAMP');

    const legacyRole = 'SYS' + 'TEM';
    const badRole = store.saveDraft(baseSave({ role: legacyRole }));
    assert.equal(badRole.ok, false);
    assert.equal(badRole.code, 'INVALID_ROLE');

    const badFields = store.saveDraft(
      baseSave({ fields: ['not', 'an', 'object'] as unknown as Record<string, unknown> }),
    );
    assert.equal(badFields.ok, false);
    assert.equal(badFields.code, 'INVALID_INPUT');
  });

  it('9. Enforces bounded maxDrafts LRU cap evicting oldest entry on overflow', () => {
    const store = new LocaleDraftPreserver({ maxDrafts: 2 });
    store.saveDraft(baseSave({ formId: 'f1', nowUtc: '2027-01-01T10:00:00Z' }));
    store.saveDraft(baseSave({ formId: 'f2', nowUtc: '2027-01-01T10:01:00Z' }));
    store.saveDraft(baseSave({ formId: 'f3', nowUtc: '2027-01-01T10:02:00Z' }));

    assert.equal(store.size(), 2);

    const r1 = store.restoreDraft({
      tenantId: 'TENANT-HOTEL-MUM-01',
      userId: 'USR-BUYER-402',
      role: 'BUYER',
      routeId: '/buyer/shifts/create',
      formId: 'f1',
      targetLocale: 'kn',
      nowUtc: '2027-01-01T10:03:00Z',
    });
    assert.equal(r1.found, false);

    const r3 = store.restoreDraft({
      tenantId: 'TENANT-HOTEL-MUM-01',
      userId: 'USR-BUYER-402',
      role: 'BUYER',
      routeId: '/buyer/shifts/create',
      formId: 'f3',
      targetLocale: 'kn',
      nowUtc: '2027-01-01T10:03:00Z',
    });
    assert.equal(r3.found, true);
  });

  it('10. Produces deterministic SHA-256 draft integrity digest sensitive to field changes', () => {
    const storeA = new LocaleDraftPreserver();
    const storeB = new LocaleDraftPreserver();

    const sA = storeA.saveDraft(baseSave());
    const sB = storeB.saveDraft(baseSave());
    assert.equal(sA.snapshot?.digestSha256, sB.snapshot?.digestSha256);
    assert.match(sA.snapshot!.digestSha256, /^[0-9a-f]{64}$/);

    const sModified = storeB.saveDraft(
      baseSave({
        expectedVersion: 1,
        fields: { headcount: 22 },
      }),
    );
    assert.notEqual(sA.snapshot?.digestSha256, sModified.snapshot?.digestSha256);
  });
});
