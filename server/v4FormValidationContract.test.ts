/**
 * AtithiOps Pack W24 — Strict Booking / Rate-Override / City-Scope Validation Tests
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  SUPPORTED_CITY_CODES,
  detectPiiOrGpsInText,
  validateBookingDraft,
  validateCitySwitchRequest,
  validateShiftRateOverride,
} from './v4FormValidationContract.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

const VALID_TENANT_UUID = '11111111-1111-4111-8111-111111111111';
const VALID_PROPERTY_UUID = '22222222-2222-4222-8222-222222222222';
const VALID_SHIFT_UUID = '33333333-3333-4333-8333-333333333333';

test('[W24-VAL-01] validateBookingDraft accepts valid payload and benign operational notes', () => {
  const res = validateBookingDraft({
    tenantId: VALID_TENANT_UUID,
    propertyId: VALID_PROPERTY_UUID,
    headcount: 25,
    ratePaise: 95000,
    startAt: '2026-12-31T12:00:00.000Z',
    endAt: '2026-12-31T20:00:00.000Z',
    notes: 'MVP Colony Sector 3 — Banquet Hall Gate 4 steward briefing at Platform B Shift 2.',
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.data.tenantId, VALID_TENANT_UUID);
    assert.equal(res.data.propertyId, VALID_PROPERTY_UUID);
    assert.equal(res.data.headcount, 25);
    assert.equal(res.data.ratePaise, 95000);
    assert.equal(res.data.startAt, '2026-12-31T12:00:00.000Z');
    assert.equal(res.data.endAt, '2026-12-31T20:00:00.000Z');
    assert.match(res.data.notes, /MVP Colony Sector 3/);
  }
});

test('[W24-VAL-02] validateBookingDraft rejects invalid UUIDs, negative/float paise rates, out-of-range headcount, inverted timestamps, and PII/GPS in notes', () => {
  const baseDraft = {
    tenantId: VALID_TENANT_UUID,
    propertyId: VALID_PROPERTY_UUID,
    headcount: 10,
    ratePaise: 85000,
    startAt: '2026-12-31T10:00:00.000Z',
    endAt: '2026-12-31T18:00:00.000Z',
    notes: 'Beach Road Ward 12 service briefing.',
  };

  // Non-object payload
  const badPayload = validateBookingDraft(null);
  assert.equal(badPayload.ok, false);
  if (!badPayload.ok) {
    assert.equal(badPayload.field, 'input');
    assert.equal(badPayload.code, 'INVALID_PAYLOAD');
  }

  // Invalid UUIDs
  for (const [field, badUuid] of [
    ['tenantId', 'not-a-uuid'],
    ['propertyId', '12345'],
    ['bookingId', 'bad-booking-id'],
    ['agencyId', ''],
  ] as const) {
    const r = validateBookingDraft({ ...baseDraft, [field]: badUuid });
    assert.equal(r.ok, false, `Expected failure for invalid ${field}`);
    if (!r.ok) {
      assert.equal(r.field, field);
      assert.equal(r.code, 'INVALID_UUID');
    }
  }

  // Negative & non-integer paise rates
  for (const badRate of [-1, -5000, 99.5, Number.NaN, Number.POSITIVE_INFINITY, '85000']) {
    const r = validateBookingDraft({ ...baseDraft, ratePaise: badRate });
    assert.equal(r.ok, false, `Expected failure for ratePaise=${String(badRate)}`);
    if (!r.ok) {
      assert.equal(r.field, 'ratePaise');
      assert.equal(r.code, 'INVALID_PAISE_RATE');
    }
  }

  // Headcount <= 0, > 500, or fractional
  for (const badHeadcount of [0, -3, 501, 1000, 12.5, '10']) {
    const r = validateBookingDraft({ ...baseDraft, headcount: badHeadcount });
    assert.equal(r.ok, false, `Expected failure for headcount=${String(badHeadcount)}`);
    if (!r.ok) {
      assert.equal(r.field, 'headcount');
      assert.equal(r.code, 'INVALID_HEADCOUNT');
    }
  }

  // Boundary headcount 1 and 500 are allowed
  assert.equal(validateBookingDraft({ ...baseDraft, headcount: 1 }).ok, true);
  assert.equal(validateBookingDraft({ ...baseDraft, headcount: 500 }).ok, true);

  // endAt <= startAt (both equal and reversed) + invalid timestamps
  for (const badEnd of ['2026-12-31T10:00:00.000Z', '2026-12-31T08:00:00.000Z']) {
    const r = validateBookingDraft({ ...baseDraft, endAt: badEnd });
    assert.equal(r.ok, false, `Expected failure for endAt=${badEnd}`);
    if (!r.ok) {
      assert.equal(r.field, 'endAt');
      assert.equal(r.code, 'INVALID_TIME_RANGE');
    }
  }

  const badStart = validateBookingDraft({ ...baseDraft, startAt: 'tomorrow' });
  assert.equal(badStart.ok, false);
  if (!badStart.ok) {
    assert.equal(badStart.field, 'startAt');
    assert.equal(badStart.code, 'INVALID_TIMESTAMP');
  }

  // Raw PII & GPS coordinates inside free-text notes (with NFKC check too)
  const piiSamples = [
    'Call +91 98765 43210 on arrival',
    'Coordinator mobile 9876543210',
    'Aadhaar 1234 5678 9012 checked',
    'Aadhaar 123456789012',
    'PAN ABCDE1234F attached',
    'Pin 17.6868 83.2185',
    'Coords 17.6868,83.2185',
    'Coords 17.6868\t83.2185',
    'Coords 17.6868/83.2185',
    'geo:17.68,83.21',
    "Meet at 17°41'N gate",
    'lat:17.68 lng:83.21',
    'Fullwidth phone ＋９１ ９８７６５ ４３２１０',
  ];
  for (const noteSample of piiSamples) {
    const r = validateBookingDraft({ ...baseDraft, notes: noteSample });
    assert.equal(r.ok, false, `Expected PII/GPS block for notes=${JSON.stringify(noteSample)}`);
    if (!r.ok) {
      assert.equal(r.field, 'notes');
      assert.equal(r.code, 'PII_OR_GPS_IN_NOTES');
    }
  }

  // Confirm benign Vizag zone names never false-positive in detectPiiOrGpsInText
  for (const safeZone of ['Beach Road Ward 12', 'MVP Colony Sector 3', 'Gajuwaka Gate 4', 'Platform B Shift 2']) {
    assert.equal(detectPiiOrGpsInText(safeZone), null, `False positive on safe note: ${safeZone}`);
  }
});

test('[W24-VAL-03] validateShiftRateOverride enforces integer paise, workerFeePaise===0, bounded reasonCode, and 1h-16h duration', () => {
  const validOverride = validateShiftRateOverride({
    shiftId: VALID_SHIFT_UUID,
    ratePaise: 125000,
    workerFeePaise: 0,
    reasonCode: 'PEAK_WEDDING_OVERTIME_SURGE',
    startAt: '2026-12-31T08:00:00.000Z',
    endAt: '2026-12-31T16:00:00.000Z',
  });
  assert.equal(validOverride.ok, true);
  if (validOverride.ok) {
    assert.equal(validOverride.data.workerFeePaise, 0);
    assert.equal(validOverride.data.durationMinutes, 480);
  }

  // Boundary durations: exact 1h and exact 16h MUST pass
  assert.equal(
    validateShiftRateOverride({
      ratePaise: 50000,
      workerFeePaise: 0,
      reasonCode: 'SHORT_BRIEFING_SHIFT',
      startAt: '2026-12-31T08:00:00.000Z',
      endAt: '2026-12-31T09:00:00.000Z',
    }).ok,
    true
  );
  assert.equal(
    validateShiftRateOverride({
      ratePaise: 240000,
      workerFeePaise: 0,
      reasonCode: 'FULL_DAY_GALA_COVERAGE',
      startAt: '2026-12-31T06:00:00.000Z',
      endAt: '2026-12-31T22:00:00.000Z',
    }).ok,
    true
  );

  // Invalid paise rates
  for (const badRate of [0, -100, 1200.25, Number.NaN, '100000']) {
    const r = validateShiftRateOverride({
      ratePaise: badRate,
      workerFeePaise: 0,
      reasonCode: 'SURGE',
      startAt: '2026-12-31T08:00:00.000Z',
      endAt: '2026-12-31T12:00:00.000Z',
    });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.field, 'ratePaise');
      assert.equal(r.code, 'INVALID_PAISE_RATE');
    }
  }

  // Strict workerFeePaise === 0 invariant (workers never pay platform fee)
  for (const badFee of [1, 500, -1, '0', null, undefined]) {
    const r = validateShiftRateOverride({
      ratePaise: 90000,
      workerFeePaise: badFee,
      reasonCode: 'SURGE',
      startAt: '2026-12-31T08:00:00.000Z',
      endAt: '2026-12-31T12:00:00.000Z',
    });
    assert.equal(r.ok, false, `Expected failure for workerFeePaise=${String(badFee)}`);
    if (!r.ok) {
      assert.equal(r.field, 'workerFeePaise');
      assert.equal(r.code, 'WORKER_FEE_MUST_BE_ZERO');
    }
  }

  // Explicit reasonCode (non-empty and <= 200 chars)
  for (const badReason of ['', '   ', 'x'.repeat(201), 42, null]) {
    const r = validateShiftRateOverride({
      ratePaise: 90000,
      workerFeePaise: 0,
      reasonCode: badReason,
      startAt: '2026-12-31T08:00:00.000Z',
      endAt: '2026-12-31T12:00:00.000Z',
    });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.field, 'reasonCode');
      assert.equal(r.code, 'INVALID_REASON_CODE');
    }
  }

  // Shift duration < 1h or > 16h or inverted
  for (const badEnd of [
    '2026-12-31T08:59:00.000Z', // 59m (< 1h)
    '2026-12-31T08:00:00.000Z', // 0m
    '2026-12-31T07:00:00.000Z', // -1h
    '2027-01-01T00:01:00.000Z', // 16h 1m (> 16h)
  ]) {
    const r = validateShiftRateOverride({
      ratePaise: 90000,
      workerFeePaise: 0,
      reasonCode: 'EVENT_EXTENSION',
      startAt: '2026-12-31T08:00:00.000Z',
      endAt: badEnd,
    });
    assert.equal(r.ok, false, `Expected failure for endAt=${badEnd}`);
    if (!r.ok) {
      assert.equal(r.field, 'endAt');
      assert.equal(r.code, 'INVALID_SHIFT_DURATION');
    }
  }
});

test('[W24-VAL-04] validateCitySwitchRequest accepts supported uppercase codes and rejects lowercase, malformed, unknown codes, and empty tenantId with 400 INVALID_CITY_SCOPE', () => {
  for (const code of SUPPORTED_CITY_CODES) {
    const okRes = validateCitySwitchRequest({
      tenantId: VALID_TENANT_UUID,
      cityCode: code,
    });
    assert.equal(okRes.ok, true, `Expected cityCode=${code} to succeed`);
    if (okRes.ok) {
      assert.equal(okRes.data.cityCode, code);
      assert.equal(okRes.data.tenantId, VALID_TENANT_UUID);
    }
  }

  // Empty / whitespace tenantId -> 400 INVALID_CITY_SCOPE
  for (const badTenant of ['', '   ', null, undefined]) {
    const r = validateCitySwitchRequest({ tenantId: badTenant, cityCode: 'VIZ' });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.status, 400);
      assert.equal(r.field, 'tenantId');
      assert.equal(r.code, 'INVALID_CITY_SCOPE');
    }
  }

  // Lowercase, padded, malformed, or unknown cityCode -> 400 INVALID_CITY_SCOPE
  for (const badCity of ['viz', 'Hyd', 'VIZ ', 'VIZAG', 'V1Z', '123', 'XXX', 'NYC', '', null]) {
    const r = validateCitySwitchRequest({ tenantId: VALID_TENANT_UUID, cityCode: badCity });
    assert.equal(r.ok, false, `Expected failure for cityCode=${String(badCity)}`);
    if (!r.ok) {
      assert.equal(r.status, 400);
      assert.equal(r.field, 'cityCode');
      assert.equal(r.code, 'INVALID_CITY_SCOPE');
    }
  }
});

test('[W24-HYGIENE-01] v4FormValidationContract.ts uses pure stdlib TypeScript with zero Zod dependency', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'server', 'v4FormValidationContract.ts'), 'utf8');
  assert.equal(/from\s+['"]zod['"]/.test(src), false, 'Must remain 100% Zod-free');
  assert.equal(/require\(['"]zod['"]\)/.test(src), false, 'Must remain 100% Zod-free');
});
