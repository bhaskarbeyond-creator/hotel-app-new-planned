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

// [V4-COPY-T12] The in-card body copy in AppStates.tsx must use booking-balance phrasing too.
// Scoped to PrepaidExhaustedCard and word-bounded, so the `onTopUp` prop identifier is not flagged.
function prepaidCardBody(): string {
  const src = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'AppStates.tsx'), 'utf8');
  const start = src.indexOf('export function PrepaidExhaustedCard(');
  assert.ok(start >= 0, 'PrepaidExhaustedCard not found in AppStates.tsx');
  const end = src.indexOf('\n}\n', start);
  assert.ok(end > start, 'PrepaidExhaustedCard body end not found');
  return src.slice(start, end);
}

test('[V4-COPY-T12-R4] PrepaidExhaustedCard body copy has no top-up or wallet wording', () => {
  const body = prepaidCardBody();
  assert.doesNotMatch(body, /\btop[\s-]?up\b/i, 'top-up copy leaked into PrepaidExhaustedCard');
  assert.doesNotMatch(body, /\bwallet\b/i, 'wallet copy leaked into PrepaidExhaustedCard');
  assert.ok(body.includes('Add booking balance before confirming new bookings.'), 'booking-balance copy missing');
});

test('[V4-COPY-T12-R5] the old AppStates leak string is gone from the whole file', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'AppStates.tsx'), 'utf8');
  assert.equal(src.includes('Top up before confirming new bookings.'), false);
});
