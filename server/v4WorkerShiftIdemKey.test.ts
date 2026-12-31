/**
 * AtithiOps V4 — PACK-W99 V4WorkerShiftOpsPanel CSPRNG UUIDv4 Idempotency Key Tests
 *
 * Verifies:
 *   1. `src/components/V4WorkerShiftOpsPanel.tsx` has ZERO `Math.random()` and ZERO `Date.now()`
 *      idempotency key generation (eliminates line 287 retry-duplicate defect flagged in W89).
 *   2. Action-scoped CSPRNG UUIDv4 idempotency keys (`shift-<kind>:<uuidv4>`) match backend
 *      `^[A-Za-z0-9._:-]{1,128}$`, stay stable across failed retries, and reset ONLY on submit
 *      success or explicit user/prop input change.
 *   3. Fail-closed `CSPRNG_UNAVAILABLE` behavior when Web Crypto APIs are missing.
 *   4. Light Mode (`0 dark:*`), pan-India (`0 Vizag Pilot`), ₹0 worker fee & zero wallet invariants.
 *
 * Zero database/server boot required (0 fail, 0 skip).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  type ShiftOpsIdempotencyState,
  createShiftOpsCsprngUuidV4Key,
  resetShiftIdempotencyState,
  resolveActionScopedShiftIdempotencyKey,
} from '../src/components/V4WorkerShiftOpsPanel';

const ROOT = path.resolve(import.meta.dirname, '..');

test('[W99-SHIFT-01] V4WorkerShiftOpsPanel removes Math.random/Date.now and wires action-scoped CSPRNG UUIDv4 key', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/components/V4WorkerShiftOpsPanel.tsx'), 'utf8');
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  assert.equal(/Math\.random\s*\(/.test(codeOnly), false, 'Must not use Math.random()');
  assert.equal(/Date\.now\s*\(/.test(codeOnly), false, 'Must not use Date.now()');
  assert.ok(codeOnly.includes('randomUUID'), 'Must use crypto.randomUUID CSPRNG');
  assert.ok(codeOnly.includes('getRandomValues'), 'Must support crypto.getRandomValues UUIDv4 fallback');
  assert.ok(
    codeOnly.includes('resolveActionScopedShiftIdempotencyKey(idempotencyStateRef.current'),
    'submitEvent must resolve action-scoped CSPRNG key'
  );
  assert.ok(
    codeOnly.includes('resetShiftIdempotencyState(idempotencyStateRef.current)'),
    'Must reset key only on success and explicit input/session changes'
  );
  assert.equal(/\bdark:/.test(src), false, 'Light Mode only (0 dark:*)');
  assert.equal(/vizag\s+pilot/i.test(src), false, 'Pan-India copy only');
  assert.equal(src.includes('whitespace-nowrap'), false, 'Mobile-safe wrap ergonomics preserved');
});

test('[W99-SHIFT-02] CSPRNG UUIDv4 key stays stable on failed retry and resets on success or input change', () => {
  const k1 = createShiftOpsCsprngUuidV4Key('REPORTING_ACK');
  const k2 = createShiftOpsCsprngUuidV4Key('REPORTING_ACK');

  assert.match(
    k1,
    /^shift-reporting_ack:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  );
  assert.match(k1, /^[A-Za-z0-9._:-]{1,128}$/, 'Must satisfy backend idempotencyKey regex');
  assert.notEqual(k1, k2, 'Distinct CSPRNG UUIDv4 keys must never collide');

  const state: ShiftOpsIdempotencyState = { key: null, fingerprint: null };
  const baseAction = {
    bookingId: '11111111-2222-4333-8444-555555555555',
    assignmentId: '22222222-3333-4444-8555-666666666666',
    eventKind: 'REPORTING_ACK',
    checklistCode: 'GATE_ARRIVAL_OK',
    statusTag: 'ACKNOWLEDGED',
    coarseZone: 'Service Gate 2',
    safeNote: 'Arriving in uniform',
  };

  const firstAttempt = resolveActionScopedShiftIdempotencyKey(state, baseAction);
  const failedRetry = resolveActionScopedShiftIdempotencyKey(state, { ...baseAction });
  assert.equal(failedRetry, firstAttempt, 'Retry of failed submit must keep exact same CSPRNG UUIDv4 key');

  const editedZone = resolveActionScopedShiftIdempotencyKey(state, {
    ...baseAction,
    coarseZone: 'Banquet Gate 4',
  });
  assert.notEqual(editedZone, firstAttempt, 'User editing coarseZone must mint a fresh UUIDv4 key');

  const editedNote = resolveActionScopedShiftIdempotencyKey(state, {
    ...baseAction,
    coarseZone: 'Banquet Gate 4',
    safeNote: 'Arrived at supervisor desk',
  });
  assert.notEqual(editedNote, editedZone, 'User editing safeNote must mint a fresh UUIDv4 key');

  const differentEvent = resolveActionScopedShiftIdempotencyKey(state, {
    bookingId: baseAction.bookingId,
    assignmentId: baseAction.assignmentId,
    eventKind: 'BREAK_START',
    checklistCode: 'MEAL_BREAK',
    statusTag: 'LOGGED',
  });
  assert.notEqual(differentEvent, editedNote, 'Switching eventKind must mint a fresh UUIDv4 key');

  resetShiftIdempotencyState(state);
  const afterSuccess = resolveActionScopedShiftIdempotencyKey(state, {
    bookingId: baseAction.bookingId,
    assignmentId: baseAction.assignmentId,
    eventKind: 'BREAK_START',
    checklistCode: 'MEAL_BREAK',
    statusTag: 'LOGGED',
  });
  assert.notEqual(afterSuccess, differentEvent, 'Success reset must mint a fresh UUIDv4 key');
});

test('[W99-SHIFT-03] getRandomValues UUIDv4 fallback works and missing Web Crypto CSPRNG fails closed', () => {
  const originalCrypto = globalThis.crypto;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');

  // Exercise getRandomValues-only branch (when randomUUID is unavailable)
  Object.defineProperty(globalThis, 'crypto', {
    value: {
      getRandomValues: originalCrypto.getRandomValues.bind(originalCrypto),
    },
    configurable: true,
    writable: true,
  });
  try {
    const fallbackKey = createShiftOpsCsprngUuidV4Key('BREAK_END');
    assert.match(
      fallbackKey,
      /^shift-break_end:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, 'crypto', descriptor);
    }
  }

  // Fail closed when CSPRNG is completely missing (zero Math.random / Date.now fallback)
  Object.defineProperty(globalThis, 'crypto', {
    value: undefined,
    configurable: true,
    writable: true,
  });
  try {
    assert.throws(() => createShiftOpsCsprngUuidV4Key('SUMMARY_CONFIRM'), /CSPRNG_UNAVAILABLE/);
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, 'crypto', descriptor);
    }
  }
});
