import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkLocaleBundleParity,
  type LocaleBundlesInput,
} from './v4LocaleBundleParityChecker';

function full5LocaleFixture(): LocaleBundlesInput {
  return {
    en: {
      shift_banner: 'Shift starts at {time} for {hotelName}',
      payout_note: 'Direct bank payout ₹{amount} with {{fee}} fee',
    },
    te: {
      shift_banner: '{hotelName} కోసం షిఫ్ట్ {time} వద్ద ప్రారంభమవుతుంది',
      payout_note: '{{fee}} ఫీజుతో ₹{amount} డైరెక్ట్ బ్యాంక్ చెల్లింపు',
    },
    hi: {
      shift_banner: '{hotelName} के लिए शिफ्ट {time} पर शुरू होती है',
      payout_note: '{{fee}} शुल्क के साथ ₹{amount} सीधा बैंक भुगतान',
    },
    ta: {
      shift_banner: '{hotelName} ஷிப்ட் {time} மணிக்கு தொடங்கும்',
      payout_note: '{{fee}} கட்டணத்துடன் ₹{amount} நேரடி வங்கி செலுத்துதல்',
    },
    kn: {
      shift_banner: '{hotelName} ಶಿಫ್ಟ್ {time} ಕ್ಕೆ ಪ್ರಾರಂಭವಾಗುತ್ತದೆ',
      payout_note: '{{fee}} ಶುಲ್ಕದೊಂದಿಗೆ ₹{amount} ನೇರ ಬ್ಯಾಂಕ್ ಪಾವತಿ',
    },
  };
}

test('1. Complete 5-locale bundle achieves 100% parity with PASS status and zero errors', () => {
  const report = checkLocaleBundleParity(full5LocaleFixture());
  assert.equal(report.overallStatus, 'PASS');
  assert.equal(report.allLocales100PercentParity, true);
  assert.equal(report.totalErrorCount, 0);
  assert.equal(report.totalWarningCount, 0);

  for (const locale of ['en', 'te', 'hi', 'ta', 'kn'] as const) {
    assert.equal(report.perLocale[locale].coveragePercent, 100);
    assert.equal(report.perLocale[locale].status, 'PASS');
  }
});

test('2. Missing translation key in any locale triggers MISSING_KEY failure and lowers coverage', () => {
  const fixture = full5LocaleFixture();
  const report = checkLocaleBundleParity({
    ...fixture,
    te: {
      shift_banner: fixture.te!.shift_banner,
    },
  });

  assert.equal(report.overallStatus, 'FAIL');
  assert.equal(report.allLocales100PercentParity, false);
  assert.equal(report.perLocale.te.coveragePercent, 50);
  assert.deepEqual(report.perLocale.te.missingKeys, ['payout_note']);
  assert.ok(
    report.perLocale.te.issues.some(
      (i) => i.code === 'MISSING_KEY' && i.key === 'payout_note'
    )
  );
});

test('3. Extra orphan key in a target locale flags EXTRA_KEY and sets allLocales100PercentParity=false', () => {
  const fixture = full5LocaleFixture();
  const report = checkLocaleBundleParity({
    ...fixture,
    hi: {
      ...fixture.hi!,
      legacy_unused_button: 'पुराना बटन',
    },
  });

  assert.equal(report.overallStatus, 'WARN');
  assert.equal(report.allLocales100PercentParity, false);
  assert.deepEqual(report.perLocale.hi.extraKeys, ['legacy_unused_button']);
  assert.ok(
    report.perLocale.hi.issues.some(
      (i) => i.code === 'EXTRA_KEY' && i.key === 'legacy_unused_button'
    )
  );
});

test('4. Empty or whitespace-only string triggers EMPTY_VALUE fail and excludes key from coverage', () => {
  const fixture = full5LocaleFixture();
  const report = checkLocaleBundleParity({
    ...fixture,
    ta: {
      ...fixture.ta!,
      payout_note: '   \n\t  ',
    },
  });

  assert.equal(report.overallStatus, 'FAIL');
  assert.equal(report.perLocale.ta.coveragePercent, 50);
  assert.ok(
    report.perLocale.ta.issues.some(
      (i) => i.code === 'EMPTY_VALUE' && i.key === 'payout_note'
    )
  );
});

test('5. Mismatched {placeholder} or {{placeholder}} triggers PLACEHOLDER_MISMATCH failure', () => {
  const fixture = full5LocaleFixture();
  const report = checkLocaleBundleParity({
    ...fixture,
    kn: {
      ...fixture.kn!,
      shift_banner: '{hotelName} ಶಿಫ್ಟ್ {wrongTime} ಕ್ಕೆ ಪ್ರಾರಂಭವಾಗುತ್ತದೆ',
    },
  });

  assert.equal(report.overallStatus, 'FAIL');
  assert.ok(
    report.perLocale.kn.issues.some(
      (i) => i.code === 'PLACEHOLDER_MISMATCH' && i.key === 'shift_banner'
    )
  );
});

test('6. HTML/XSS script tag or inline handler triggers HTML_INJECTION_TAG failure', () => {
  const fixture = full5LocaleFixture();
  const report = checkLocaleBundleParity({
    ...fixture,
    te: {
      ...fixture.te!,
      shift_banner:
        '<img src=x onerror=alert(1)> {hotelName} {time}',
    },
    hi: {
      ...fixture.hi!,
      shift_banner: '<script>steal()</script> {hotelName} {time}',
    },
  });

  assert.equal(report.overallStatus, 'FAIL');
  assert.ok(
    report.perLocale.te.issues.some((i) => i.code === 'HTML_INJECTION_TAG')
  );
  assert.ok(
    report.perLocale.hi.issues.some((i) => i.code === 'HTML_INJECTION_TAG')
  );
});

test('7. Non-INR $ or USD currency strings emit CURRENCY_FORMAT_WARNING without failing parity coverage', () => {
  const report = checkLocaleBundleParity({
    en: { wage_msg: 'Minimum payout $12 USD per shift' },
    te: { wage_msg: 'షిఫ్ట్‌కు కనీస చెల్లింపు USD 12' },
    hi: { wage_msg: 'प्रति शिफ्ट न्यूनतम भुगतान $12' },
    ta: { wage_msg: 'ஷிப்டுக்கு குறைந்தபட்ச ஊதியம் $12' },
    kn: { wage_msg: 'ಪ್ರತಿ ಶಿಫ್ಟ್ ಕನಿಷ್ಠ ವೇತನ USD 12' },
  });

  assert.equal(report.overallStatus, 'WARN');
  assert.equal(report.totalErrorCount, 0);
  assert.equal(report.totalWarningCount, 5);
  for (const locale of ['en', 'te', 'hi', 'ta', 'kn'] as const) {
    assert.ok(
      report.perLocale[locale].issues.some(
        (i) => i.code === 'CURRENCY_FORMAT_WARNING' && i.severity === 'WARNING'
      )
    );
  }
});

test('8. Prototype keys (constructor, __proto__) are handled safely without pollution or crash', () => {
  // Use JSON.parse so "__proto__" is created as a genuine own property key.
  const dictJson =
    '{"__proto__":"Safe {id}","constructor":"Ctor {id}","toString":"Str"}';
  const makeDict = () => JSON.parse(dictJson) as Record<string, string>;

  const report = checkLocaleBundleParity({
    en: makeDict(),
    te: makeDict(),
    hi: makeDict(),
    ta: makeDict(),
    kn: makeDict(),
  });

  assert.equal(report.overallStatus, 'PASS');
  assert.equal(report.allLocales100PercentParity, true);
  assert.equal(report.perLocale.en.canonicalKeyCount, 3);
  assert.equal(({} as Record<string, unknown>)['polluted'], undefined);
});

test('9. Telugu, Hindi, Tamil, and Kannada Unicode scripts and raw control-char detection work accurately', () => {
  const clean = checkLocaleBundleParity({
    en: { welcome: 'AtithiOps Safety' },
    te: { welcome: 'అతిథిఆప్స్ భద్రత' },
    hi: { welcome: 'अतिथिऑप्स सुरक्षा' },
    ta: { welcome: 'அதிதிஆப்ஸ் பாதுகாப்பு' },
    kn: { welcome: 'ಅತಿಥಿಆಪ್ಸ್ ಸುರಕ್ಷತೆ' },
  });
  assert.equal(clean.overallStatus, 'PASS');

  const dirty = checkLocaleBundleParity({
    en: { welcome: 'AtithiOps Safety' },
    te: { welcome: 'అతిథిఆప్స్\u0007భద్రత' },
    hi: { welcome: 'अतिथिऑप्स सुरक्षा' },
    ta: { welcome: 'அதிதிஆப்ஸ் பாதுகாப்பு' },
    kn: { welcome: 'ಅತಿಥಿಆಪ್ಸ್ ಸುರಕ್ಷತೆ' },
  });
  assert.equal(dirty.overallStatus, 'FAIL');
  assert.ok(
    dirty.perLocale.te.issues.some((i) => i.code === 'RAW_CONTROL_CHAR')
  );
});

test('10. Parity report digest SHA-256 is deterministic across identical runs and changes on translation edit', () => {
  const r1 = checkLocaleBundleParity(full5LocaleFixture());
  const r2 = checkLocaleBundleParity(full5LocaleFixture());
  const modified = full5LocaleFixture();
  modified.kn!.payout_note = '{{fee}} ಶುಲ್ಕದೊಂದಿಗೆ ₹{amount} ಬ್ಯಾಂಕ್ ಪಾವತಿ';
  const r3 = checkLocaleBundleParity(modified);

  assert.match(r1.reportDigestSha256, /^[0-9a-f]{64}$/);
  assert.equal(r1.reportDigestSha256, r2.reportDigestSha256);
  assert.notEqual(r1.reportDigestSha256, r3.reportDigestSha256);
});
