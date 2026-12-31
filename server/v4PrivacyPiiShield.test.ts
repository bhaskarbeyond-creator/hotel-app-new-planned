import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyM3BandSuppression,
  detectRawPii,
  escapeCsvCell,
  redactPii,
} from './v4PrivacyPiiShield';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '..');

test('[PACK-W16-01] M3 k>=5 suppression blocks single-bucket total differencing, preserves UNKNOWN != 0, and omits raw cohortSize', () => {
  // Single <5 bucket ("zone-a": 3) + valid >=5 buckets ("zone-b": 6, "zone-c": 18) + missing count ("zone-unknown": null)
  const output = applyM3BandSuppression([
    { id: 'zone-a', label: 'Zone A', count: 3 },
    { id: 'zone-b', label: 'Zone B', count: 6 },
    { id: 'zone-c', label: 'Zone C', count: 18 },
    { id: 'zone-unknown', label: 'Zone Unknown', count: null },
    { id: 'zone-neg', label: 'Zone Negative', count: -2 },
    { id: 'zone-nan', label: 'Zone NaN', count: Number.NaN },
  ]);

  assert.equal(output.length, 6);

  // Never emits raw cohortSize or count
  for (const row of output) {
    assert.equal('cohortSize' in row, false);
    assert.equal('count' in row, false);
    assert.equal('rawCount' in row, false);
  }

  // Primary <5 suppressed
  assert.equal(output[0].band, 'SUPPRESSED');
  assert.equal(output[0].suppressed, true);
  assert.equal(output[0].suppressionReason, 'PRIMARY_K_LT_5');

  // Complementary suppression applied to next-smallest valid bucket (6 -> SUPPRESSED, blocking differencing)
  assert.equal(output[1].band, 'SUPPRESSED');
  assert.equal(output[1].suppressed, true);
  assert.equal(output[1].suppressionReason, 'COMPLEMENTARY');

  // Largest bucket (>= 15) stays visible as coarse band '15+'
  assert.equal(output[2].band, '15+');
  assert.equal(output[2].suppressed, false);
  assert.equal(output[2].suppressionReason, 'NONE');

  // Missing/invalid counts MUST emit 'UNKNOWN' (never 0)
  for (const idx of [3, 4, 5]) {
    assert.equal(output[idx].band, 'UNKNOWN');
    assert.equal(output[idx].suppressed, true);
    assert.equal(output[idx].suppressionReason, 'UNKNOWN_COUNT');
    assert.notEqual(output[idx].band, '0' as unknown);
  }

  // When >=2 buckets are already primary-suppressed, no extra complementary suppression is needed
  const twoSmall = applyM3BandSuppression([
    { id: 's1', count: 2 },
    { id: 's2', count: 4 },
    { id: 'ok1', count: 7 },
    { id: 'ok2', count: 12 },
  ]);
  assert.equal(twoSmall[0].band, 'SUPPRESSED');
  assert.equal(twoSmall[1].band, 'SUPPRESSED');
  assert.equal(twoSmall[2].band, '5-9');
  assert.equal(twoSmall[2].suppressed, false);
  assert.equal(twoSmall[3].band, '10-14');
  assert.equal(twoSmall[3].suppressed, false);
});

test('[PACK-W16-02] escapeCsvCell neutralizes single-line and multiline CSV formula injection vectors', () => {
  const dangerousInputs = [
    '=SUM(A1:A2)',
    '+1+1',
    '-2+3',
    '@SUM(1+1)',
    '\t=cmd()',
    '\r=cmd()',
    '|calc',
    '=\nfoo',
    '=\rfoo',
    '+\nbar',
    '-\nbaz',
    'safe text\n=cmd()',
    'safe text\r\n+HYPERLINK("http://x")',
    'safe text\r-1',
    '  =1+1',
  ];

  for (const payload of dangerousInputs) {
    const escaped = escapeCsvCell(payload);
    // Unwrapped inner string must never start a formula directly or right after newline
    const unwrapped =
      escaped.startsWith('"') && escaped.endsWith('"')
        ? escaped.slice(1, -1).replace(/""/g, '"')
        : escaped;
    assert.equal(
      /^[=+\-@\t\r|]/.test(unwrapped),
      false,
      `Formula lead remained unneutralized in ${JSON.stringify(escaped)}`
    );
    assert.equal(
      /(?:\r\n|\r|\n)[=+\-@\t|]/.test(unwrapped),
      false,
      `Multiline formula lead remained unneutralized in ${JSON.stringify(escaped)}`
    );
    assert.equal(unwrapped.includes("'"), true);
  }

  // Benign strings stay clean without spurious apostrophe neutralization
  assert.equal(escapeCsvCell('Banjara Hills'), 'Banjara Hills');
  assert.equal(escapeCsvCell('Hyderabad, Telangana'), '"Hyderabad, Telangana"');
  assert.equal(escapeCsvCell(null), '');
  assert.equal(escapeCsvCell(undefined), '');
});

test('[PACK-W16-03] detectRawPii and redactPii catch all 5 PII classes while preserving benign city/zone names', () => {
  const mobileSample = 'Call +91 9876543210 or 9123456789 urgently';
  const aadhaarSample = 'Aadhaar: 2345 6789 0123 and 345678901234';
  const panSample = 'PAN card ABCDE1234F uploaded';
  const upiSample = 'Pay via ravi.kumar@ybl, test@okhdfcbank, ops@okicici, crew@upi';
  const gpsSample = 'Venue pin 17.6868, 83.2185 near gate';

  const mobileDetect = detectRawPii(mobileSample);
  assert.equal(mobileDetect.hasPii, true);
  assert.deepEqual(mobileDetect.categories, ['INDIAN_MOBILE']);
  const mobileRedacted = redactPii(mobileSample);
  assert.equal(mobileRedacted.includes('9876543210'), false);
  assert.equal(mobileRedacted.includes('9123456789'), false);
  assert.equal(mobileRedacted.includes('[REDACTED_MOBILE]'), true);

  const aadhaarDetect = detectRawPii(aadhaarSample);
  assert.equal(aadhaarDetect.hasPii, true);
  assert.deepEqual(aadhaarDetect.categories, ['AADHAAR']);
  const aadhaarRedacted = redactPii(aadhaarSample);
  assert.equal(aadhaarRedacted.includes('2345 6789 0123'), false);
  assert.equal(aadhaarRedacted.includes('345678901234'), false);
  assert.equal(aadhaarRedacted.includes('[REDACTED_AADHAAR]'), true);

  const panDetect = detectRawPii(panSample);
  assert.equal(panDetect.hasPii, true);
  assert.deepEqual(panDetect.categories, ['PAN']);
  const panRedacted = redactPii(panSample);
  assert.equal(panRedacted.includes('ABCDE1234F'), false);
  assert.equal(panRedacted.includes('[REDACTED_PAN]'), true);

  const upiDetect = detectRawPii(upiSample);
  assert.equal(upiDetect.hasPii, true);
  assert.deepEqual(upiDetect.categories, ['UPI_HANDLE']);
  assert.equal(upiDetect.count, 4);
  const upiRedacted = redactPii(upiSample);
  for (const vpa of ['ravi.kumar@ybl', 'test@okhdfcbank', 'ops@okicici', 'crew@upi']) {
    assert.equal(upiRedacted.includes(vpa), false);
  }
  assert.equal(upiRedacted.includes('[REDACTED_UPI]'), true);

  const gpsDetect = detectRawPii(gpsSample);
  assert.equal(gpsDetect.hasPii, true);
  assert.deepEqual(gpsDetect.categories, ['GPS_COORDS']);
  const gpsRedacted = redactPii(gpsSample);
  assert.equal(gpsRedacted.includes('17.6868'), false);
  assert.equal(gpsRedacted.includes('83.2185'), false);
  assert.equal(gpsRedacted.includes('[REDACTED_GPS]'), true);

  // Benign zone & city names remain completely untouched with zero false positives
  const benignLabels = [
    'Banjara Hills',
    'Madhurawada Zone',
    'Hitec City Convention Corridor',
    'Jubilee Hills Zone 2',
  ];
  for (const benign of benignLabels) {
    const check = detectRawPii(benign);
    assert.equal(check.hasPii, false, `Unexpected PII false positive on "${benign}"`);
    assert.equal(redactPii(benign), benign);
  }

  // Hygiene gate on module source
  const srcPath = path.join(WORKSPACE_ROOT, 'server', 'v4PrivacyPiiShield.ts');
  const src = readFileSync(srcPath, 'utf8');
  assert.equal(/\bSYSTEM\b/.test(src), false);
  assert.equal(/vizag\s+pilot/i.test(src), false);
  assert.equal(/(?:^|[\s"'`])dark:[a-zA-Z0-9_[\]#/.-]+/.test(src), false);
});
