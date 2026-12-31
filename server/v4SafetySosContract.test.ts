import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  SosContractError,
  assertNoRawGpsInSosNote,
  detectRawGpsInSosNote,
  resolveEmergencyDispatchStatus,
  suppressSosIncidentBands,
} from './v4SafetySosContract.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTRACT_FILE = path.join(__dirname, 'v4SafetySosContract.ts');

test('[PACK-W38-01] suppressSosIncidentBands enforces M3 k>=5, complementary suppression, UNKNOWN on invalid, and zero cohortSize', () => {
  // Single primary <5 bucket triggers complementary suppression on next-smallest valid bucket
  const singleLow = suppressSosIncidentBands([
    { id: 's1', zone: 'Zone A', count: 2 },
    { id: 's2', zone: 'Zone B', count: 7 },
    { id: 's3', zone: 'Zone C', count: 16 },
    { id: 's4', zone: 'Zone D', count: null },
    { id: 's5', zone: 'Zone E', count: -3 },
    { id: 's6', zone: 'Zone F', count: Number.NaN },
    { id: 's7', zone: 'Zone G', count: 12 },
  ]);

  assert.equal(singleLow.length, 7);
  assert.equal(singleLow[0].band, 'SUPPRESSED');
  assert.equal(singleLow[0].suppressed, true);
  assert.equal(singleLow[0].suppressionReason, 'PRIMARY_K_LT_5');

  // Next-smallest valid bucket (count=7) is suppressed via COMPLEMENTARY so totals cannot be differenced
  assert.equal(singleLow[1].band, 'SUPPRESSED');
  assert.equal(singleLow[1].suppressed, true);
  assert.equal(singleLow[1].suppressionReason, 'COMPLEMENTARY');

  assert.equal(singleLow[2].band, '15+');
  assert.equal(singleLow[2].suppressed, false);
  assert.equal(singleLow[2].suppressionReason, 'NONE');

  // Invalid / missing counts yield UNKNOWN (never 0)
  for (const idx of [3, 4, 5]) {
    assert.equal(singleLow[idx].band, 'UNKNOWN');
    assert.equal(singleLow[idx].suppressed, true);
    assert.equal(singleLow[idx].suppressionReason, 'UNKNOWN_COUNT');
  }

  assert.equal(singleLow[6].band, '10-14');
  assert.equal(singleLow[6].suppressed, false);

  // Zero raw count or cohortSize leakage anywhere in serialized rows
  const serialized = JSON.stringify(singleLow);
  assert.equal(/\bcohortSize\b/.test(serialized), false);
  assert.equal(/\brawCount\b/.test(serialized), false);
  assert.equal(/"count"\s*:/.test(serialized), false);

  // Two primary <5 buckets do not unnecessarily suppress a 5-9 bucket
  const twoLow = suppressSosIncidentBands([
    { id: 'a', count: 1 },
    { id: 'b', count: 4 },
    { id: 'c', count: 6 },
  ]);
  assert.equal(twoLow[0].suppressionReason, 'PRIMARY_K_LT_5');
  assert.equal(twoLow[1].suppressionReason, 'PRIMARY_K_LT_5');
  assert.equal(twoLow[2].band, '5-9');
  assert.equal(twoLow[2].suppressed, false);
});

test('[PACK-W38-02] assertNoRawGpsInSosNote rejects decimal lat/lng, geo:, degrees, and lat:/lng: while allowing benign zones', () => {
  // Benign operational zone names pass cleanly
  assert.equal(
    assertNoRawGpsInSosNote('Medical support requested near Banjara Hills main porch'),
    'Medical support requested near Banjara Hills main porch'
  );
  assert.equal(
    assertNoRawGpsInSosNote('Security assistance at Gajuwaka Gate 4'),
    'Security assistance at Gajuwaka Gate 4'
  );
  assert.equal(
    assertNoRawGpsInSosNote('Banquet Hall 2, Sector 4 exit corridor'),
    'Banquet Hall 2, Sector 4 exit corridor'
  );

  // Blocked raw GPS formats
  const blockedNotes = [
    'Worker waiting at 17.6868, 83.2185 near parking',
    'Coords 12.9716 77.5946 outside service dock',
    'Pin shared geo:17.6868,83.2185?q=exit',
    'Bearing 17°41\'12"N 83°13\'06"E',
    'Approx 17.6868° N location',
    'Sent lat: 17.6868, lng: 83.2185 in chat',
    'Beacon lat=12.9716 lon=77.5946',
  ];

  for (const badNote of blockedNotes) {
    const check = detectRawGpsInSosNote(badNote);
    assert.equal(check.safe, false, `Expected GPS rejection for: ${badNote}`);
    assert.throws(
      () => assertNoRawGpsInSosNote(badNote),
      (err: unknown) =>
        err instanceof SosContractError &&
        err.status === 400 &&
        err.code === 'RAW_GPS_FORBIDDEN'
    );
  }

  assert.throws(
    () => assertNoRawGpsInSosNote('   '),
    (err: unknown) =>
      err instanceof SosContractError &&
      err.status === 400 &&
      err.code === 'INVALID_SOS_NOTE'
  );
});

test('[PACK-W38-03] resolveEmergencyDispatchStatus fails closed with 503 when unconfigured/placeholder and never leaks secrets or SYSTEM roles', () => {
  // Missing keys -> 503 fail closed
  const emptyRes = resolveEmergencyDispatchStatus({});
  assert.equal(emptyRes.status, 503);
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.error, 'DISPATCH_PROVIDER_NOT_CONFIGURED');
  assert.equal(emptyRes.live, false);
  assert.equal(emptyRes.missingEnv.length, 3);

  // Placeholder values -> 503 fail closed
  const placeholderRes = resolveEmergencyDispatchStatus({
    EMERGENCY_DISPATCH_API_KEY: 'placeholder',
    EMERGENCY_DISPATCH_WEBHOOK_URL: 'https://hooks.example.invalid/sos',
    EMERGENCY_DISPATCH_SIGNING_SECRET: 'changeme',
  });
  assert.equal(placeholderRes.status, 503);
  assert.equal(placeholderRes.ok, false);
  assert.equal(placeholderRes.error, 'DISPATCH_PROVIDER_NOT_CONFIGURED');
  assert.equal(placeholderRes.live, false);
  assert.deepEqual(placeholderRes.missingEnv, [
    'EMERGENCY_DISPATCH_API_KEY',
    'EMERGENCY_DISPATCH_SIGNING_SECRET',
  ]);

  // All configured -> 200 live true, without echoing secret strings
  const secretToken = 'live_dispatch_secret_value_9988';
  const liveRes = resolveEmergencyDispatchStatus({
    EMERGENCY_DISPATCH_API_KEY: 'edk_prod_real_key_1234',
    EMERGENCY_DISPATCH_WEBHOOK_URL: 'https://dispatch.atithi.example/v1/sos',
    EMERGENCY_DISPATCH_SIGNING_SECRET: secretToken,
  });
  assert.equal(liveRes.status, 200);
  assert.equal(liveRes.ok, true);
  assert.equal(liveRes.error, null);
  assert.equal(liveRes.live, true);
  assert.deepEqual(liveRes.missingEnv, []);
  assert.equal(JSON.stringify(liveRes).includes(secretToken), false);

  // Static hygiene on v4SafetySosContract.ts
  const src = fs.readFileSync(CONTRACT_FILE, 'utf8');
  assert.equal(/\bSYSTEM\b/.test(src), false);
  assert.equal(new RegExp(`(?:^|[\\s"'\`])${'da'}rk:[a-zA-Z0-9_[\\]#/.-]+`).test(src), false);
  assert.equal(new RegExp(['vizag', 'pilot'].join('\\s+'), 'i').test(src), false);
});
