// [V4-COPY-T11] The prepaid-exhausted CTA must not use worker-wallet "top up" copy.
// There is no worker wallet (₹0 worker fee · No worker wallet). Buyers top up a booking balance instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const KEY = 'state.prepaid-exhausted-mid-flow.cta';
const LOCALES = ['en', 'te', 'hi'] as const;
const WALLET_OR_TOPUP = /top[\s-]?up|wallet|టాప్|వాలెట్|वॉलेट|रिचार्ज/i;

function ctaFor(locale: string): string {
  const text = fs.readFileSync(path.join(process.cwd(), 'src', 'i18n', `${locale}.ts`), 'utf8');
  const lines = text.split('\n').filter((l) => l.includes(`'${KEY}'`));
  assert.equal(lines.length, 1, `${locale}.ts must define ${KEY} exactly once`);
  const m = /:\s*'([^']*)'/.exec(lines[0]);
  assert.ok(m, `${locale}.ts ${KEY} value not parseable`);
  return m[1];
}

test('[V4-COPY-T11-R1] en prepaid CTA is booking-balance phrasing, not "Top up wallet"', () => {
  assert.equal(ctaFor('en'), 'Add booking balance');
});

test('[V4-COPY-T11-R2] no locale keeps wallet or top-up wording in the prepaid CTA', () => {
  for (const locale of LOCALES) {
    const v = ctaFor(locale);
    assert.ok(v.trim().length > 0, `${locale} CTA empty`);
    assert.doesNotMatch(v, WALLET_OR_TOPUP, `${locale} CTA leaks wallet/top-up copy: ${v}`);
  }
});

test('[V4-COPY-T11-R3] the English source no longer contains the leaked "Top up wallet" string', () => {
  const en = fs.readFileSync(path.join(process.cwd(), 'src', 'i18n', 'en.ts'), 'utf8');
  assert.equal(en.includes('Top up wallet'), false);
});
