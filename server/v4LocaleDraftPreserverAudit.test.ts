import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LocaleDraftPreserver, type SaveDraftInput, type DraftScope } from './v4LocaleDraftPreserver.ts';

// R-tests for the turn-7 brutal audit of v4LocaleDraftPreserver.
// Each test was red-checked against the pre-fix module before the fix was applied.

const SCOPE: DraftScope = {
  tenantId: 'TENANT-HOTEL-MUM-01',
  userId: 'USR-BUYER-402',
  role: 'BUYER',
  routeId: '/buyer/shifts/create',
  formId: 'shift-requisition-form',
};

function save(overrides: Partial<SaveDraftInput> = {}): SaveDraftInput {
  return {
    ...SCOPE,
    locale: 'en',
    dirty: true,
    nowUtc: '2027-01-01T10:00:00Z',
    ttlMs: 20 * 60 * 1000,
    fields: { shiftTitle: 'Banquet Stewards Evening Batch', cityCode: 'MUM' },
    ...overrides,
  };
}

describe('v4LocaleDraftPreserver audit R-tests', () => {
  // P1: PII value check only ran on strings, so a 12-digit Aadhaar sent as a JS number was stored.
  it('R1 strips an Aadhaar-shaped NUMBER value (typeof number) instead of persisting it', () => {
    const store = new LocaleDraftPreserver();
    const r = store.saveDraft(save({ fields: { shiftTitle: 'Stewards', refCode: 432187651098 } }));
    assert.equal(r.ok, true);
    assert.equal(Object.hasOwn(r.snapshot!.fields, 'refCode'), false, 'numeric Aadhaar-shaped value persisted');
    assert.ok(r.blockedKeysStripped.includes('refCode'));
  });

  // P1: PAN/IFSC regexes were case-sensitive; lowercase forms typed into a form were persisted.
  it('R2 strips a lowercase PAN value hidden under a neutral key', () => {
    const store = new LocaleDraftPreserver();
    const r = store.saveDraft(save({ fields: { shiftTitle: 'Stewards', remarks: 'abcde1234f on file' } }));
    assert.equal(Object.hasOwn(r.snapshot!.fields, 'remarks'), false, 'lowercase PAN persisted');
  });

  it('R3 strips a lowercase IFSC value hidden under a neutral key', () => {
    const store = new LocaleDraftPreserver();
    const r = store.saveDraft(save({ fields: { shiftTitle: 'Stewards', note: 'hdfc0001234' } }));
    assert.equal(Object.hasOwn(r.snapshot!.fields, 'note'), false, 'lowercase IFSC persisted');
  });

  // P2 (resource): no bound on field count or value size, so one save could hold unbounded memory.
  it('R4 rejects a single string value larger than 4096 characters', () => {
    const store = new LocaleDraftPreserver();
    const r = store.saveDraft(save({ fields: { shiftTitle: 'x'.repeat(4097) } }));
    assert.equal(r.ok, false);
    assert.equal(r.code, 'INVALID_INPUT');
  });

  it('R5 rejects more than 200 fields in one draft', () => {
    const store = new LocaleDraftPreserver();
    const fields: Record<string, string> = {};
    for (let i = 0; i < 201; i += 1) fields[`f${i}`] = 'v';
    const r = store.saveDraft(save({ fields }));
    assert.equal(r.ok, false);
    assert.equal(r.code, 'INVALID_INPUT');
  });

  // P1 (cross-user): a global LRU let one principal evict another principal's drafts.
  it('R6 one principal flooding the cache cannot evict another principal’s draft', () => {
    const store = new LocaleDraftPreserver({ maxDrafts: 5 });
    const victim = save({ userId: 'USR-VICTIM-1', fields: { shiftTitle: 'Victim draft' } });
    assert.equal(store.saveDraft(victim).ok, true);
    for (let i = 0; i < 10; i += 1) {
      store.saveDraft(save({ userId: 'USR-ATTACKER', formId: `form-${i}`, fields: { shiftTitle: `a${i}` } }));
    }
    const restored = store.restoreDraft({ ...SCOPE, userId: 'USR-VICTIM-1', targetLocale: 'en', nowUtc: '2027-01-01T10:01:00Z' });
    assert.equal(restored.code, 'RESTORED', 'victim draft was evicted by another principal');
  });

  // P2 (version race): version restarted at 1 after clear/expiry, so a stale writer holding version 1 could overwrite a fresh draft.
  it('R7 version never goes backwards after clearDraft, so a stale expectedVersion cannot match a new draft', () => {
    const store = new LocaleDraftPreserver();
    const first = store.saveDraft(save());
    assert.equal(first.snapshot!.version, 1);
    assert.equal(store.clearDraft(SCOPE), true);
    const second = store.saveDraft(save({ fields: { shiftTitle: 'New draft after logout' } }));
    assert.ok(second.snapshot!.version > 1, `version reset to ${second.snapshot!.version}`);
    const stale = store.saveDraft(save({ expectedVersion: 1, fields: { shiftTitle: 'Stale overwrite' } }));
    assert.equal(stale.code, 'VERSION_CONFLICT');
  });

  // P2 (input contract): ttlMs: null silently fell back to the 30m default instead of being rejected.
  it('R8 rejects ttlMs: null rather than silently applying the default', () => {
    const store = new LocaleDraftPreserver();
    const r = store.saveDraft(save({ ttlMs: null as unknown as number }));
    assert.equal(r.ok, false);
    assert.equal(r.code, 'INVALID_TTL');
  });

  // P2 (data loss): substring blocklist dropped legitimate fields such as companyName ("pan" in "company").
  it('R9 keeps legitimate non-PII fields that merely contain a blocked fragment (companyName, panelHeight, timeSpan)', () => {
    const store = new LocaleDraftPreserver();
    const r = store.saveDraft(save({ fields: { companyName: 'Atithi Banquets', panelHeight: 12, timeSpan: '6h' } }));
    assert.equal(r.ok, true);
    assert.equal(r.snapshot!.fields.companyName, 'Atithi Banquets');
    assert.equal(r.snapshot!.fields.panelHeight, 12);
    assert.equal(r.snapshot!.fields.timeSpan, '6h');
  });

  // Regression guards (must stay green): real PII keys are still blocked after the fixes above.
  it('R10 guard: PAN-, OTP-, bank-, and compound-style PII keys remain blocked', () => {
    const store = new LocaleDraftPreserver();
    const r = store.saveDraft(save({
      fields: { shiftTitle: 'S', PAN_number: 'x1', pannumber: 'x2', otpCode: '123456', bankAccountNo: '9988', accountNo: '1122' },
    }));
    assert.equal(r.ok, true);
    for (const k of ['PAN_number', 'pannumber', 'otpCode', 'bankAccountNo', 'accountNo']) {
      assert.equal(Object.hasOwn(r.snapshot!.fields, k), false, `${k} was persisted`);
    }
  });

  it('R11 guard: prototype-style keys never reach the snapshot as inherited properties', () => {
    const store = new LocaleDraftPreserver();
    const r = store.saveDraft(save({ fields: { shiftTitle: 'S', hasOwnProperty: 'x', toString: 'y' } }));
    assert.equal(r.ok, true);
    assert.equal(Object.getPrototypeOf(r.snapshot!.fields), null);
    assert.equal(r.snapshot!.fields.hasOwnProperty, 'x');
  });

  it('R12 guard: digest distinguishes string "1" from number 1 and length-prefixes keys', () => {
    const a = new LocaleDraftPreserver();
    const b = new LocaleDraftPreserver();
    const da = a.saveDraft(save({ nowUtc: '2027-01-01T10:00:00Z', fields: { shiftTitle: 'S', n: '1' } })).snapshot!.digestSha256;
    const db = b.saveDraft(save({ nowUtc: '2027-01-01T10:00:00Z', fields: { shiftTitle: 'S', n: 1 } })).snapshot!.digestSha256;
    assert.notEqual(da, db);
  });
});
