import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  I18nParityError,
  REQUIRED_I18N_LOCALES,
  assertValidI18nDictionaries,
  auditI18nDictionaries,
  extractIcuPlaceholders,
  type NestedLocaleDict,
  type SupportedI18nLocale,
} from './v4MultiLangI18nParityGuard.js';

function createBaseline5LocaleFixture(): Record<SupportedI18nLocale, NestedLocaleDict> {
  return {
    en: {
      common: {
        greeting: 'Welcome, {name}. Your {count} shifts settle {amount} with ₹0 worker fee.',
        fatigueCap: 'Rest >= 8h and rolling weekly cap <= 48h across India.',
      },
      payout: {
        dbtTitle: 'Direct Bank DBT for {name}',
      },
    },
    te: {
      common: {
        greeting: 'స్వాగతం, {name}. మీ {count} షిఫ్టులకు ₹0 ఫీజుతో {amount} జమ అవుతుంది.',
        fatigueCap: 'భారతదేశం అంతటా విశ్రాంతి >= 8h మరియు వారపు పరిమితి <= 48h.',
      },
      payout: {
        dbtTitle: '{name} కోసం నేరుగా బ్యాంక్ DBT',
      },
    },
    hi: {
      common: {
        greeting: 'स्वागत है, {name}। आपकी {count} शिफ्ट का {amount} ₹0 शुल्क पर सीधे बैंक में आएगा।',
        fatigueCap: 'पूरे भारत में विश्राम >= 8h और साप्ताहिक सीमा <= 48h।',
      },
      payout: {
        dbtTitle: '{name} के लिए डायरेक्ट बैंक DBT',
      },
    },
    ta: {
      common: {
        greeting: 'நல்வரவு, {name}. உங்கள் {count} ஷிப்டுகளுக்கு ₹0 கட்டணத்தில் {amount} செலுத்தப்படும்.',
        fatigueCap: 'இந்தியா முழுவதும் ஓய்வு >= 8h மற்றும் வார வரம்பு <= 48h.',
      },
      payout: {
        dbtTitle: '{name} என்பவருக்கான நேரடி வங்கி DBT',
      },
    },
    kn: {
      common: {
        greeting: 'ಸ್ವಾಗತ, {name}. ನಿಮ್ಮ {count} ಶಿಫ್ಟ್‌ಗಳಿಗೆ ₹0 ಶುಲ್ಕದೊಂದಿಗೆ {amount} ಜಮೆಯಾಗುತ್ತದೆ.',
        fatigueCap: 'ಭಾರತದಾದ್ಯಂತ ವಿಶ್ರಾಂತಿ >= 8h ಮತ್ತು ವಾರದ ಮಿತಿ <= 48h.',
      },
      payout: {
        dbtTitle: '{name} ಅವರಿಗೆ ನೇರ ಬ್ಯಾಂಕ್ DBT',
      },
    },
  };
}

describe('AtithiOps V4 — 5-Language i18n Parity & Copy-Safety Guard', () => {
  it('1. passes 100% key parity, ICU placeholder parity, and Pan-India Light-Mode copy safety across en, te, hi, ta, kn', () => {
    const bundle = createBaseline5LocaleFixture();
    const report = auditI18nDictionaries(bundle);

    assert.equal(report.ok, true, `Unexpected violations: ${JSON.stringify(report.issues)}`);
    assert.deepEqual(report.issues, []);
    assert.deepEqual(report.localesChecked, [...REQUIRED_I18N_LOCALES]);
    assert.equal(report.totalBaselineKeys, 3);
    assert.equal(assertValidI18nDictionaries(bundle).ok, true);
  });

  it('2. detects missing keys, orphan extra keys, missing locales, and unsupported locale codes', () => {
    const bundle = createBaseline5LocaleFixture();
    delete (bundle.ta.payout as Record<string, unknown>).dbtTitle;
    (bundle.kn.common as Record<string, unknown>).orphanOnlyKey = 'ಹೆಚ್ಚುವரி ಕೀ';

    const report = auditI18nDictionaries({
      ...bundle,
      fr: { common: { greeting: 'Bonjour' } },
    });

    assert.equal(report.ok, false);
    assert.ok(
      report.issues.some(
        (i) => i.code === 'MISSING_KEY' && i.locale === 'ta' && i.key === 'payout.dbtTitle'
      )
    );
    assert.ok(
      report.issues.some(
        (i) => i.code === 'EXTRA_KEY' && i.locale === 'kn' && i.key === 'common.orphanOnlyKey'
      )
    );
    assert.ok(
      report.issues.some((i) => i.code === 'UNSUPPORTED_LOCALE' && i.locale === 'fr')
    );

    const missingKnBundle = createBaseline5LocaleFixture();
    delete (missingKnBundle as Partial<Record<SupportedI18nLocale, NestedLocaleDict>>).kn;
    const missingLocReport = auditI18nDictionaries(missingKnBundle);
    assert.equal(missingLocReport.ok, false);
    assert.ok(
      missingLocReport.issues.some(
        (i) => i.code === 'MISSING_LOCALE' && i.locale === 'kn'
      )
    );
  });

  it('3. flags empty, whitespace-only, zero-width invisible, and control-char translation strings', () => {
    const bundle = createBaseline5LocaleFixture();
    (bundle.te.payout as Record<string, string>).dbtTitle = '   \t\u200B  ';
    (bundle.hi.payout as Record<string, string>).dbtTitle = '';

    const report = auditI18nDictionaries(bundle);
    assert.equal(report.ok, false);
    assert.ok(
      report.issues.some(
        (i) => i.code === 'EMPTY_VALUE' && i.locale === 'te' && i.key === 'payout.dbtTitle'
      )
    );
    assert.ok(
      report.issues.some(
        (i) => i.code === 'EMPTY_VALUE' && i.locale === 'hi' && i.key === 'payout.dbtTitle'
      )
    );
  });

  it('4. enforces ICU interpolation placeholder parity ({count}, {amount}, {name}) and rejects unbalanced braces', () => {
    const bundle = createBaseline5LocaleFixture();
    // Mistyped/missing placeholder in `hi`: omits `{amount}`, adds typo `{amout}`
    (bundle.hi.common as Record<string, string>).greeting =
      'स्वागत है, {name}। आपकी {count} शिफ्ट का {amout} प्राप्त होगा।';
    // Unclosed brace in `kn`
    (bundle.kn.payout as Record<string, string>).dbtTitle = '{name ಅವರಿಗೆ ಬ್ಯಾಂಕ್ DBT';

    const report = auditI18nDictionaries(bundle);
    assert.equal(report.ok, false);

    const mismatch = report.issues.find(
      (i) => i.code === 'PLACEHOLDER_MISMATCH' && i.locale === 'hi' && i.key === 'common.greeting'
    );
    assert.ok(mismatch);
    assert.deepEqual(mismatch.details?.missing, ['amount']);
    assert.deepEqual(mismatch.details?.extra, ['amout']);

    assert.ok(
      report.issues.some(
        (i) =>
          i.code === 'UNBALANCED_ICU_BRACES' &&
          i.locale === 'kn' &&
          i.key === 'payout.dbtTitle'
      )
    );
  });

  it('5. extracts nested ICU plural/select placeholders accurately across all 5 locales', () => {
    const icu = extractIcuPlaceholders(
      'Hello {name}, {count, plural, one {# shift worth {amount}} other {# shifts worth {amount}}}'
    );
    assert.equal(icu.ok, true);
    if (icu.ok) {
      assert.deepEqual(icu.placeholders, ['amount', 'count', 'name']);
    }

    const nestedDict = {
      en: { msg: '{name} has {count, plural, one {# shift ({amount})} other {# shifts ({amount})}}' },
      te: { msg: '{name} వద్ద {count, plural, one {# షిఫ్ట్ ({amount})} other {# షిப்டులు ({amount})}}' },
      hi: { msg: '{name} के पास {count, plural, one {# शिफ्ट ({amount})} other {# शिफ्ट ({amount})}}' },
      ta: { msg: '{name} இடம் {count, plural, one {# ஷிப்ட் ({amount})} other {# ஷிப்டுகள் ({amount})}}' },
      kn: { msg: '{name} ಬಳಿ {count, plural, one {# ಶಿಫ್ಟ್ ({amount})} other {# ಶಿಫ್ಟ್‌ಗಳು ({amount})}}' },
    };
    const res = auditI18nDictionaries(nestedDict);
    assert.equal(res.ok, true);
  });

  it('6. rejects raw HTML tags, <script>, inline event handlers, and javascript: URIs without false positives on <=/>= comparisons', () => {
    const bundle = createBaseline5LocaleFixture();
    (bundle.en.payout as Record<string, string>).dbtTitle = '<b>{name}</b> Bank DBT';
    (bundle.ta.payout as Record<string, string>).dbtTitle =
      '<img src=x onerror="alert(1)"> {name}';
    (bundle.te.common as Record<string, string>).fatigueCap =
      '<script>evil()</script> విశ్రాంతి';
    (bundle.hi.common as Record<string, string>).fatigueCap =
      'लिंक javascript:void(0) देखें';

    const report = auditI18nDictionaries(bundle);
    assert.equal(report.ok, false);
    const htmlIssues = report.issues.filter((i) => i.code === 'FORBIDDEN_HTML_OR_SCRIPT');
    assert.equal(htmlIssues.length, 4);
  });

  it('7. rejects forbidden dark:* Tailwind class tokens in any locale copy string', () => {
    const bundle = createBaseline5LocaleFixture();
    (bundle.kn.common as Record<string, string>).fatigueCap =
      'bg-white dark:bg-slate-900 ವಿಶ್ರಾಂತಿ';

    const report = auditI18nDictionaries(bundle);
    assert.equal(report.ok, false);
    assert.ok(
      report.issues.some(
        (i) =>
          i.code === 'FORBIDDEN_DARK_MODE_CLASS' &&
          i.locale === 'kn' &&
          i.key === 'common.fatigueCap'
      )
    );
  });

  it('8. detects single-city lock regressions (only in Hyderabad, Telangana only, localized locks) across all locales', () => {
    const bundle = createBaseline5LocaleFixture();
    (bundle.en.common as Record<string, string>).fatigueCap =
      'Shifts available only in Hyderabad right now.';
    (bundle.en.payout as Record<string, string>).dbtTitle =
      'Direct Bank DBT for {name} (Telangana only)';
    (bundle.te.common as Record<string, string>).fatigueCap =
      'ఈ సేవ హైదరాబాద్‌లో మాత్రమే అందుబాటులో ఉంది.';
    (bundle.hi.common as Record<string, string>).fatigueCap =
      'यह सेवा केवल हैदराबाद में उपलब्ध है।';
    (bundle.ta.common as Record<string, string>).fatigueCap =
      'இந்த சேவை ஹைதராபாத்தில் மட்டும் கிடைக்கும்.';
    (bundle.kn.common as Record<string, string>).fatigueCap =
      'ಈ ಸೇವೆ ಹೈದರಾಬಾದ್‌ನಲ್ಲಿ ಮಾತ್ರ ಲಭ್ಯವಿದೆ.';

    const report = auditI18nDictionaries(bundle);
    assert.equal(report.ok, false);
    const cityLockIssues = report.issues.filter(
      (i) => i.code === 'SINGLE_CITY_LOCK_REGRESSION'
    );
    assert.equal(cityLockIssues.length, 6);
  });

  it('9. throws structured I18nParityError, rejects malformed non-string entries, and guarantees zero external dependencies', () => {
    const badBundle = createBaseline5LocaleFixture();
    (badBundle.ta.common as Record<string, unknown>).greeting = 12345;

    assert.throws(
      () => assertValidI18nDictionaries(badBundle),
      (err: unknown) =>
        err instanceof I18nParityError &&
        err.code === 'I18N_PARITY_VIOLATION' &&
        err.issues.some((i) => i.code === 'INVALID_DICTIONARY' || i.code === 'MISSING_KEY')
    );

    const source = fs.readFileSync(
      path.join(process.cwd(), 'server', 'v4MultiLangI18nParityGuard.ts'),
      'utf8'
    );
    assert.equal(/\bimport\s+/.test(source), false);
    assert.equal(/\brequire\s*\(/.test(source), false);
  });
});
