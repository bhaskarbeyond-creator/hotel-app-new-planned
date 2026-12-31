import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { generateClientIdempotencyKey } from '../src/components/StandbyReplacementsPanel.tsx';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const FORBIDDEN_DARK_RE = new RegExp(`(?:^|[\\s"'\`])${'da'}${'rk:'}[a-zA-Z0-9_[\\]#/.-]+`, 'g');
const FORBIDDEN_PILOT_CITY_RE = new RegExp(`${'Vizag'}\\s+${'Pilot'}`, 'i');
const FORBIDDEN_ROLE_RE = new RegExp(`\\b${'SYS'}${'TEM'}\\b`);

test('[PACK-W83-01] StandbyReplacementsPanel removes Math.random & Date.now idempotency fallback', () => {
  const panelSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/StandbyReplacementsPanel.tsx'),
    'utf8'
  );
  assert.equal(/Math\.random/.test(panelSrc), false, 'StandbyReplacementsPanel.tsx must contain zero Math.random() calls');
  assert.match(panelSrc, /cryptoProvider\.getRandomValues/);
  assert.match(panelSrc, /Uint8Array\(16\)/);
  assert.match(panelSrc, /CRYPTO_UNAVAILABLE/);
});

test('[PACK-W83-02] generateClientIdempotencyKey emits valid UUIDv4 via randomUUID & CSPRNG getRandomValues fallback', () => {
  // 1. Default runtime CSPRNG path produces valid prefixed UUIDv4
  const liveKeyA = generateClientIdempotencyKey('quote');
  const liveKeyB = generateClientIdempotencyKey('quote');
  assert.notEqual(liveKeyA, liveKeyB);
  assert.ok(liveKeyA.startsWith('quote-'));
  assert.match(liveKeyA.slice('quote-'.length), UUID_V4_RE);
  assert.match(liveKeyB.slice('quote-'.length), UUID_V4_RE);

  // 2. Fallback path when randomUUID is missing uses getRandomValues + sets RFC 4122 v4 & variant bits
  const forcedAllZero = generateClientIdempotencyKey('standby', {
    getRandomValues: (arr) => {
      arr.fill(0x00);
      return arr;
    },
  });
  assert.equal(forcedAllZero, 'standby-00000000-0000-4000-8000-000000000000');
  assert.match(forcedAllZero.slice('standby-'.length), UUID_V4_RE);

  const forcedAllFF = generateClientIdempotencyKey('standby', {
    getRandomValues: (arr) => {
      arr.fill(0xff);
      return arr;
    },
  });
  assert.equal(forcedAllFF, 'standby-ffffffff-ffff-4fff-bfff-ffffffffffff');
  assert.match(forcedAllFF.slice('standby-'.length), UUID_V4_RE);

  // 3. Fallback produces unique randomized UUIDv4 across samples when backed by Node webcrypto.getRandomValues
  const seen = new Set<string>();
  for (let i = 0; i < 32; i++) {
    const key = generateClientIdempotencyKey('quote', {
      getRandomValues: (arr) => globalThis.crypto.getRandomValues(arr),
    });
    const uuidPart = key.slice('quote-'.length);
    assert.match(uuidPart, UUID_V4_RE);
    assert.equal(seen.has(key), false);
    seen.add(key);
  }
});

test('[PACK-W83-03] generateClientIdempotencyKey fails closed when CSPRNG is absent & preserves Light Mode / 4-role hygiene', () => {
  assert.throws(
    () => generateClientIdempotencyKey('quote', {}),
    /CRYPTO_UNAVAILABLE/
  );
  assert.throws(
    () => generateClientIdempotencyKey('quote', null),
    /CRYPTO_UNAVAILABLE/
  );
  assert.throws(
    () => generateClientIdempotencyKey('quote', { randomUUID: undefined, getRandomValues: undefined }),
    /CRYPTO_UNAVAILABLE/
  );

  for (const relPath of [
    'src/components/StandbyReplacementsPanel.tsx',
    'server/v4StandbyIdempotencyKey.test.ts',
  ] as const) {
    const raw = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    assert.equal(raw.match(FORBIDDEN_DARK_RE), null, `${relPath} must not contain dark classes`);
    assert.equal(FORBIDDEN_PILOT_CITY_RE.test(raw), false, `${relPath} must remain pan-India`);
    assert.equal(FORBIDDEN_ROLE_RE.test(raw), false, `${relPath} must contain zero 5th-role literals`);
  }
});
