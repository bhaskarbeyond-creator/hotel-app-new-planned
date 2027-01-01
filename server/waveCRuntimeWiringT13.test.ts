/**
 * [V4-WIRE-T13] Five standalone modules wired into live core paths (productApi, waveCBatch2Api,
 * waveCE2eApi). Every wired constant is value-identical to the literal it replaces, so no public
 * shape, error code, or auth/MFA/RLS behavior changes.
 *
 *   R1  productApi body cap       <- v4RequestSafetyGuard.DEFAULT_MAX_BODY_BYTES (1 MiB)
 *   R2  productApi HOUR_MS        <- v4ShiftOverlapDetector.MS_PER_HOUR
 *   R3  productApi rate-limit cap <- v4SecurityMiddlewareBundle.DEFAULT_RATE_LIMIT_MAX_BUCKETS (5000)
 *   R4  waveCBatch2Api queue page <- v4WiredRequestSchemas DEFAULT/MAX_PAGINATION_LIMIT (25 / 100)
 *   R5  waveCE2eApi failure log   <- v4PiiLogScrubber.scrubLogString (log-only second pass)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { DEFAULT_MAX_BODY_BYTES } from './v4RequestSafetyGuard';
import { MS_PER_HOUR } from './v4ShiftOverlapDetector';
import { DEFAULT_RATE_LIMIT_MAX_BUCKETS } from './v4SecurityMiddlewareBundle';
import { DEFAULT_PAGINATION_LIMIT, MAX_PAGINATION_LIMIT } from './v4WiredRequestSchemas';
import { scrubLogString } from './v4PiiLogScrubber';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('[T13-R1] productApi body cap is wired to v4RequestSafetyGuard and stays 1 MiB', () => {
  const src = read('server/productApi.ts');
  assert.match(src, /import \{ DEFAULT_MAX_BODY_BYTES \} from '\.\/v4RequestSafetyGuard';/);
  assert.match(src, /const MAX_BODY_BYTES = DEFAULT_MAX_BODY_BYTES;/);
  assert.equal(DEFAULT_MAX_BODY_BYTES, 1024 * 1024);
});

test('[T13-R2] productApi HOUR_MS is wired to v4ShiftOverlapDetector.MS_PER_HOUR', () => {
  const src = read('server/productApi.ts');
  assert.match(src, /import \{ MS_PER_HOUR \} from '\.\/v4ShiftOverlapDetector';/);
  assert.match(src, /const HOUR_MS = MS_PER_HOUR;/);
  assert.equal(MS_PER_HOUR, 60 * 60 * 1000);
});

test('[T13-R3] productApi rate-limit entry cap is wired to v4SecurityMiddlewareBundle and stays 5000', () => {
  const src = read('server/productApi.ts');
  assert.match(src, /import \{ DEFAULT_RATE_LIMIT_MAX_BUCKETS \} from '\.\/v4SecurityMiddlewareBundle';/);
  assert.match(src, /const MAX_RATE_LIMIT_ENTRIES = DEFAULT_RATE_LIMIT_MAX_BUCKETS;/);
  assert.equal(DEFAULT_RATE_LIMIT_MAX_BUCKETS, 5_000);
});

test('[T13-R4] waveCBatch2Api queue page bounds are wired to v4WiredRequestSchemas and stay 25 / 100', () => {
  const src = read('server/waveCBatch2Api.ts');
  assert.match(
    src,
    /import \{DEFAULT_PAGINATION_LIMIT,MAX_PAGINATION_LIMIT\} from '\.\/v4WiredRequestSchemas';/
  );
  assert.match(src, /const QUEUE_PAGE_DEFAULT = DEFAULT_PAGINATION_LIMIT;/);
  assert.match(src, /const QUEUE_PAGE_MAX = MAX_PAGINATION_LIMIT;/);
  assert.equal(DEFAULT_PAGINATION_LIMIT, 25);
  assert.equal(MAX_PAGINATION_LIMIT, 100);
});

test('[T13-R5] waveCE2eApi operation-failure log passes through scrubLogString, which redacts e-mail and PAN', () => {
  const src = read('server/waveCE2eApi.ts');
  assert.match(src, /import \{scrubLogString\} from '\.\/v4PiiLogScrubber';/);
  assert.match(src, /'\[wave-c-bindings\] operation failed',scrubLogString\(sanitizeLogString\(/);
  const sample = 'user ravi.kumar@example.com PAN ABCDE1234F failed';
  const scrubbed = scrubLogString(sample);
  assert.equal(scrubbed.includes('ravi.kumar@example.com'), false, 'email must be redacted');
  assert.equal(scrubbed.includes('ABCDE1234F'), false, 'PAN must be redacted');
});

test('[T13-R6] WIRED_CORE_ROUTER reaches at least 25 after this wiring', async () => {
  const { classifyV4Modules, summarize } = await import('./wiringStatusClassifier');
  const s = summarize(classifyV4Modules(ROOT));
  assert.ok(s.WIRED_CORE_ROUTER >= 25, `WIRED_CORE_ROUTER=${s.WIRED_CORE_ROUTER}, expected >= 25`);
});
