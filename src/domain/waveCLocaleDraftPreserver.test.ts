import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import {
  WaveCLocaleDraftPreserver,
  waveCLocaleDrafts,
  sha256Hex,
  clearWaveCDraftsForPrincipal,
  MAX_ALLOWED_DRAFT_TTL_MS,
  type WaveCSaveDraftInput,
} from './waveCLocaleDraftPreserver.ts';
import { LocaleDraftPreserver } from '../../server/v4LocaleDraftPreserver.ts';

const T0 = '2027-01-01T10:00:00.000Z';
const T0_MS = Date.UTC(2027, 0, 1, 10, 0, 0);
const SCOPE = { tenantId: 'tenant-a', userId: 'user-1', role: 'BUYER', routeId: 'buyer.venues.check-in-rules', formId: 'preference' };
// JWT-shaped fixture built at runtime so no hardcoded credential-like literal exists in source.
const jwtLikeValue = ['eyJ' + 'A'.repeat(14), 'B'.repeat(16), 'C'.repeat(16)].join('.');

function save(preserver: WaveCLocaleDraftPreserver, overrides: Partial<WaveCSaveDraftInput> = {}) {
  return preserver.saveDraft({
    ...SCOPE,
    locale: 'en',
    dirty: true,
    nowUtc: T0,
    fields: { instruction: 'Use service gate 3', headcount: 18 },
    ...overrides,
  });
}

test('[WC-DRAFT-01] en -> te -> hi locale switches keep dirty edits intact (P1 regression)', () => {
  const store = new WaveCLocaleDraftPreserver();
  // 1. User types edits in `en`, then switches the route locale to `te`.
  const en = save(store, { locale: 'en' });
  assert.equal(en.ok, true);
  assert.equal(en.code, 'SAVED');
  // 2. Shell remounts in `te`: route restores the snapshot for the new locale.
  const te = store.restoreDraft({ ...SCOPE, targetLocale: 'te', nowUtc: '2027-01-01T10:00:30.000Z' });
  assert.equal(te.found, true, 'dirty edits must survive the en -> te remount');
  assert.equal(te.snapshot!.savedInLocale, 'en');
  assert.equal(te.snapshot!.restoredInLocale, 'te');
  assert.deepEqual({ ...te.snapshot!.fields }, { instruction: 'Use service gate 3', headcount: 18 });
  // 3. User adds one more edit in `te`, then switches to `hi`.
  const te2 = save(store, { locale: 'te', fields: { instruction: 'Use service gate 3', headcount: 18, shiftNote: 'Evening banquet' }, expectedVersion: 1 });
  assert.equal(te2.ok, true);
  assert.equal(te2.snapshot!.version, 2, 'optimistic version increments on each preserve');
  const hi = store.restoreDraft({ ...SCOPE, targetLocale: 'hi', nowUtc: '2027-01-01T10:01:00.000Z' });
  assert.equal(hi.found, true, 'dirty edits must survive the te -> hi remount');
  assert.deepEqual({ ...hi.snapshot!.fields }, { instruction: 'Use service gate 3', headcount: 18, shiftNote: 'Evening banquet' });
  assert.equal(hi.snapshot!.version, 2);
  assert.equal(hi.snapshot!.dirty, true);
});

test('[WC-DRAFT-02] integrity digest is byte-identical to the server contract and to node:crypto', () => {
  // sha256Hex must match node:crypto for arbitrary content.
  for (const sample of ['', 'abc', 'atithiops.v4.locale_draft_snapshot', '₹0 · తెలుగు · ಕನ್ನಡ']) {
    assert.equal(sha256Hex(sample), createHash('sha256').update(sample, 'utf8').digest('hex'));
  }
  // Identical save through the server preserver and the client mirror must produce
  // the same canonical snapshot digest (exact strict-contract mirror).
  const client = new WaveCLocaleDraftPreserver();
  const server = new LocaleDraftPreserver();
  const common = { ...SCOPE, locale: 'en', dirty: true, nowUtc: T0, fields: { instruction: 'Use service gate 3', headcount: 18 } };
  const c = client.saveDraft(common);
  const s = server.saveDraft(common);
  assert.equal(c.ok, true);
  assert.equal(s.ok, true);
  assert.match(c.snapshot!.digestSha256, /^[0-9a-f]{64}$/);
  assert.equal(c.snapshot!.digestSha256, s.snapshot!.digestSha256, 'client digest must equal server digest for identical input');
  const restored = client.restoreDraft({ ...SCOPE, targetLocale: 'te', nowUtc: '2027-01-01T10:00:10.000Z' });
  assert.equal(restored.found, true);
  assert.equal(restored.snapshot!.digestSha256, s.snapshot!.digestSha256);
});

test('[WC-DRAFT-03] zero raw Aadhaar/PAN/OTP/password/UPI/bank/secret keys or values are preserved', () => {
  const store = new WaveCLocaleDraftPreserver();
  const res = save(store, {
    fields: {
      instruction: 'Use service gate 3',
      aadhaarNumber: '1234 5678 9012',
      panRef: 'ABCDE1234F',
      otpCode: '123456',
      passwordHint: 'hunter2',
      upiVpa: 'victim@upi',
      bankAccountNo: '1234567890',
      ifscCode: 'HDFC0001234',
      jwtToken: jwtLikeValue,
      sessionBlob: jwtLikeValue,
      csrfToken: 'abc',
      cardCvv: '123',
      note: 'IFSC HDFC0001234 inside a note',
    },
  });
  assert.equal(res.ok, true);
  assert.deepEqual(
    [...res.blockedKeysStripped].sort(),
    ['aadhaarNumber', 'bankAccountNo', 'cardCvv', 'csrfToken', 'ifscCode', 'jwtToken', 'note', 'otpCode', 'panRef', 'passwordHint', 'sessionBlob', 'upiVpa'],
    'PII/secret keys and values must be stripped fail-closed (sessionBlob proves value-pattern stripping)',
  );
  assert.deepEqual({ ...res.snapshot!.fields }, { instruction: 'Use service gate 3' });
  // Nothing safe left -> refuse to store an empty shell.
  const empty = save(new WaveCLocaleDraftPreserver(), { fields: { panRef: 'ABCDE1234F' } });
  assert.equal(empty.ok, false);
  assert.equal(empty.code, 'EMPTY_AFTER_PII_STRIP');
});

test('[WC-DRAFT-04] TTL is hard-capped at 30 minutes and expired snapshots are evicted', () => {
  const store = new WaveCLocaleDraftPreserver();
  const tooLong = save(store, { ttlMs: MAX_ALLOWED_DRAFT_TTL_MS + 1 });
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.code, 'INVALID_TTL');
  const exact = save(store, { ttlMs: MAX_ALLOWED_DRAFT_TTL_MS });
  assert.equal(exact.ok, true);
  assert.equal(exact.snapshot!.expiresAtUtc, '2027-01-01T10:30:00.000Z');
  const justBefore = store.restoreDraft({ ...SCOPE, targetLocale: 'te', nowUtc: '2027-01-01T10:29:59.999Z' });
  assert.equal(justBefore.found, true);
  const after = store.restoreDraft({ ...SCOPE, targetLocale: 'hi', nowUtc: '2027-01-01T10:30:00.000Z' });
  assert.equal(after.found, false);
  assert.equal(after.code, 'EXPIRED');
  assert.equal(store.size(), 0, 'expired snapshot must be evicted');
});

test('[WC-DRAFT-05] drafts clear on submit success, logout and tenant/user change', () => {
  const store = new WaveCLocaleDraftPreserver();
  save(store);
  // Explicit submit success clears exactly this route/form snapshot.
  assert.equal(store.clearDraft({ ...SCOPE }), true);
  assert.equal(store.restoreDraft({ ...SCOPE, targetLocale: 'te', nowUtc: T0 }).found, false);
  // Logout clears every snapshot for the principal.
  save(store, { routeId: 'buyer.settings.team', formId: 'preference' });
  save(store, { routeId: 'buyer.leads.briefing-notes', formId: 'intake' });
  save(store, { userId: 'user-2' });
  save(store, { tenantId: 'tenant-b' });
  assert.equal(store.size(), 4);
  assert.equal(store.clearPrincipalDrafts({ tenantId: 'tenant-a', userId: 'user-1' }), 2, 'logout purges all snapshots of the signed-in principal');
  assert.equal(store.restoreDraft({ ...SCOPE, targetLocale: 'en', nowUtc: T0 }).found, false);
  assert.equal(store.size(), 2, 'other principals and tenants are untouched');
  assert.equal(store.clearPrincipalDrafts({ tenantId: 'tenant-a' }), 1, 'tenant-wide purge (user switch) clears the remaining tenant-a snapshot');
  assert.equal(store.size(), 1);
  // Application helper delegates to the singleton store.
  waveCLocaleDrafts.saveDraft({ ...SCOPE, tenantId: 'tenant-b', locale: 'te', dirty: true, nowUtc: T0, fields: { note: 'singleton draft' } });
  assert.equal(clearWaveCDraftsForPrincipal({ tenantId: 'tenant-b' }), 1);
  assert.equal(waveCLocaleDrafts.size(), 0);
});

test('[WC-DRAFT-06] optimistic version with expectedVersion CAS fails closed on conflict', () => {
  const store = new WaveCLocaleDraftPreserver();
  const first = save(store, { expectedVersion: 0 });
  assert.equal(first.ok, true);
  assert.equal(first.snapshot!.version, 1);
  const stale = save(store, { expectedVersion: 0 });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'VERSION_CONFLICT');
  const second = save(store, { expectedVersion: 1 });
  assert.equal(second.ok, true);
  assert.equal(second.snapshot!.version, 2);
});

test('[WC-DRAFT-07] strict validation: roles, locales, timestamps, prototype keys, primitives', () => {
  const store = new WaveCLocaleDraftPreserver();
  assert.equal(save(store, { role: 'SYSTEM' }).code, 'INVALID_ROLE');
  assert.equal(save(store, { role: 'buyer' }).code, 'INVALID_ROLE');
  assert.equal(save(store, { locale: 'fr' }).code, 'INVALID_LOCALE');
  assert.equal(save(store, { dirty: 'yes' }).code, 'INVALID_BOOLEAN_FLAG');
  assert.equal(save(store, { nowUtc: '2027-02-31T10:00:00.000Z' }).code, 'INVALID_TIMESTAMP');
  assert.equal(save(store, { nowUtc: '2027-01-01 10:00:00' }).code, 'INVALID_TIMESTAMP');
  assert.equal(save(store, { fields: { ['__proto__']: 'x' } }).code, 'UNSAFE_PROTOTYPE_KEY');
  assert.equal(save(store, { fields: { nested: { a: 1 } } }).code, 'INVALID_INPUT');
  assert.equal(save(store, { fields: { bad: Number.NaN } }).code, 'INVALID_INPUT');
  assert.equal(save(store, { fields: { bad: undefined } }).code, 'INVALID_INPUT');
  // Public (unauthenticated) surfaces are fail-closed: no role means no save.
  assert.equal(save(store, { role: 'PUBLIC' }).code, 'INVALID_ROLE');
});

test('[WC-DRAFT-08] bounded LRU store: oldest snapshot is evicted beyond maxDrafts', () => {
  const store = new WaveCLocaleDraftPreserver({ maxDrafts: 2 });
  save(store, { routeId: 'a' });
  save(store, { routeId: 'b' });
  save(store, { routeId: 'c' });
  assert.equal(store.size(), 2);
  assert.equal(store.restoreDraft({ ...SCOPE, routeId: 'a', targetLocale: 'te', nowUtc: T0 }).found, false, 'oldest draft evicted');
  assert.equal(store.restoreDraft({ ...SCOPE, routeId: 'b', targetLocale: 'te', nowUtc: T0 }).found, true);
  assert.equal(store.restoreDraft({ ...SCOPE, routeId: 'c', targetLocale: 'te', nowUtc: T0 }).found, true);
});

test('[WC-DRAFT-09] tampered snapshot fails integrity verification and is cleared', () => {
  const store = new WaveCLocaleDraftPreserver();
  save(store);
  // Reach in and tamper like a corrupted cache line would.
  const key = [...(store as unknown as { drafts: Map<string, { fields: Map<string, unknown>; digestSha256: string }> }).drafts.keys()][0];
  const rec = (store as unknown as { drafts: Map<string, { fields: Map<string, unknown>; digestSha256: string }> }).drafts.get(key)!;
  rec.fields.set('instruction', 'Tampered after save');
  const r = store.restoreDraft({ ...SCOPE, targetLocale: 'te', nowUtc: T0 });
  assert.equal(r.found, false);
  assert.equal(r.code, 'INTEGRITY_MISMATCH');
  assert.equal(store.size(), 0, 'tampered snapshot must be cleared, never shown');
});
